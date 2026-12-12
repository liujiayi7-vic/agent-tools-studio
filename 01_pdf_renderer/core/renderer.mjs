import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { buildDocumentHtml } from './templates.mjs';

const execFileAsync = promisify(execFile);
const MAX_INPUT_CHARS = 500_000;
const BROWSER_IDLE_TTL_MS = 90_000;

let sharedBrowserPromise = null;
let sharedBrowserIdleTimer = null;
let activeRenderCount = 0;

function scheduleBrowserIdleClose() {
  if (sharedBrowserIdleTimer) clearTimeout(sharedBrowserIdleTimer);
  sharedBrowserIdleTimer = setTimeout(async () => {
    if (activeRenderCount > 0 || !sharedBrowserPromise) return;
    const p = sharedBrowserPromise;
    sharedBrowserPromise = null;
    try {
      const b = await p;
      await b?.close?.();
    } catch {
      // ignore close errors on idle cleanup
    }
  }, BROWSER_IDLE_TTL_MS);
  sharedBrowserIdleTimer.unref?.();
}

async function acquireSharedBrowser(puppeteer, launchOpts) {
  if (sharedBrowserIdleTimer) {
    clearTimeout(sharedBrowserIdleTimer);
    sharedBrowserIdleTimer = null;
  }
  if (sharedBrowserPromise) {
    try {
      const existing = await sharedBrowserPromise;
      if (existing && existing.connected) {
        return existing;
      }
    } catch {
      // fall through and relaunch
    }
    sharedBrowserPromise = null;
  }

  sharedBrowserPromise = puppeteer.launch(launchOpts);
  try {
    const browser = await sharedBrowserPromise;
    browser.once('disconnected', () => {
      sharedBrowserPromise = null;
    });
    return browser;
  } catch (err) {
    sharedBrowserPromise = null;
    throw err;
  }
}

export function findBrowserExecutable() {
  const envCandidates = [
    process.env.APIFY_CHROME_EXECUTABLE_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
  ].filter(Boolean);

  const platformCandidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome-stable',
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
          ];

  for (const candidate of [...envCandidates, ...platformCandidates]) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function tryLoadPuppeteer() {
  for (const modName of ['puppeteer-core', 'puppeteer']) {
    try {
      const mod = await import(modName);
      return mod.default || mod;
    } catch {
      // 未安装该包时尝试下一种方式
    }
  }
  return null;
}

/**
 * 使用 Puppeteer 渲染 PDF（生产容器 / Apify 首选：支持精准页码页眉页脚、拦截外网请求防 SSRF）
 */
async function renderWithPuppeteer(puppeteer, html, options, executablePath) {
  const launchArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--font-render-hinting=none',
  ];

  const launchOpts = { headless: true, args: launchArgs };
  if (executablePath) launchOpts.executablePath = executablePath;

  activeRenderCount += 1;
  let page = null;
  try {
    const browser = await acquireSharedBrowser(puppeteer, launchOpts);
    page = await browser.newPage();
    // 彻底关闭页面内 JS 与所有外部网络请求，防止 SSRF / 内网探测
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:') || url === 'about:blank') {
        req.continue();
      } else {
        req.abort();
      }
    });

    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 20_000 });

    const showPageNumbers = options.showPageNumbers !== false;
    const footerFont = `'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', Arial, sans-serif`;
    const pdfUint8 = await page.pdf({
      format: options.pageSize === 'Letter' ? 'Letter' : 'A4',
      landscape: Boolean(options.landscape),
      printBackground: true,
      displayHeaderFooter: showPageNumbers,
      headerTemplate: '<div></div>',
      footerTemplate: showPageNumbers
        ? `<div style="width:100%;font-size:8px;color:#94a3b8;padding:0 15mm;display:flex;justify-content:space-between;font-family:${footerFont};">
             <span>${(options.footerLabel || '').replace(/[<>&"]/g, '')}</span>
             <span><span class="pageNumber"></span> / <span class="totalPages"></span></span>
           </div>`
        : '<div></div>',
      margin: {
        top: '16mm',
        right: '15mm',
        bottom: showPageNumbers ? '18mm' : '15mm',
        left: '15mm',
      },
    });
    return { buffer: Buffer.from(pdfUint8), engine: 'puppeteer' };
  } finally {
    try {
      await page?.close?.();
    } catch {
      // ignore page close errors
    }
    activeRenderCount = Math.max(0, activeRenderCount - 1);
    scheduleBrowserIdleClose();
  }
}

/**
 * 零依赖本机 Chrome / Edge CLI 回退引擎（方便无 npm install 时本地直接验出真实 PDF）
 */
async function renderWithBrowserCli(executablePath, html, options = {}) {
  const tmpBase = options.tmpBaseDir || process.env.AGENT_PDF_TMPDIR || os.tmpdir();
  fs.mkdirSync(tmpBase, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(tmpBase, 'agent-pdf-'));
  const htmlPath = path.join(tmpDir, 'doc.html');
  const pdfPath = path.join(tmpDir, 'out.pdf');
  const userDataDir = path.join(tmpDir, 'profile');

  try {
    fs.writeFileSync(htmlPath, html, 'utf8');
    // 使用 pathToFileURL 对路径中的 #、空格及中文进行标准百分号编码，防止被浏览器当作 URL fragment 打开目录页
    const fileUrl = pathToFileURL(htmlPath).href;
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-default-apps',
      '--no-first-run',
      '--no-pdf-header-footer',
      `--user-data-dir=${userDataDir}`,
      `--print-to-pdf=${pdfPath}`,
      fileUrl,
    ];
    await execFileAsync(executablePath, args, { timeout: 25_000, windowsHide: true });
    if (!fs.existsSync(pdfPath)) {
      throw new Error('Browser finished without generating output PDF file.');
    }
    const buffer = fs.readFileSync(pdfPath);
    return { buffer, engine: 'chromium-cli' };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows Chrome/Edge exits asynchronously and may briefly hold profile files
    }
  }
}

/**
 * 估算 PDF 页数（扫描标准 PDF Page 对象标记，无需重型解析库）
 */
function estimatePdfPageCount(pdfBuffer) {
  const text = pdfBuffer.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? Math.max(1, matches.length) : 1;
}

/**
 * 统一 PDF 渲染主入口
 */
export async function renderDocumentToPdf(input = {}) {
  const rawLen =
    String(input.markdown || '').length +
    String(input.html || '').length +
    JSON.stringify(input.invoiceData || '').length;

  if (rawLen === 0) {
    throw Object.assign(
      new Error('At least one of `markdown`, `html`, or `invoiceData` must be provided.'),
      { status: 400 }
    );
  }
  if (rawLen > MAX_INPUT_CHARS) {
    throw Object.assign(
      new Error(`Input content exceeds maximum size (${MAX_INPUT_CHARS} chars).`),
      { status: 413 }
    );
  }

  const startedAt = Date.now();
  const { html, template, invoiceSummary } = buildDocumentHtml(input);
  const executablePath = findBrowserExecutable();
  const puppeteer = await tryLoadPuppeteer();

  let rendered;
  if (puppeteer && executablePath) {
    rendered = await renderWithPuppeteer(puppeteer, html, input, executablePath);
  } else if (puppeteer && !executablePath) {
    rendered = await renderWithPuppeteer(puppeteer, html, input, undefined);
  } else if (executablePath) {
    rendered = await renderWithBrowserCli(executablePath, html, input);
  } else {
    throw new Error(
      'No Chromium/Chrome/Edge browser executable found. Install Chrome or deploy with the provided Dockerfile.'
    );
  }

  if (!rendered.buffer || rendered.buffer.length < 100 || !rendered.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new Error('Rendered output is not a valid PDF document.');
  }

  const fileId = crypto.randomBytes(12).toString('hex');
  const safeBaseName = String(input.filename || input.title || `${template}-document`)
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'document';

  return {
    fileId,
    filename: safeBaseName.endsWith('.pdf') ? safeBaseName : `${safeBaseName}.pdf`,
    template,
    engine: rendered.engine,
    pdfBuffer: rendered.buffer,
    sizeBytes: rendered.buffer.length,
    pageCount: estimatePdfPageCount(rendered.buffer),
    renderMs: Date.now() - startedAt,
    invoiceSummary,
    htmlPreview: input.returnHtml ? html : undefined,
  };
}

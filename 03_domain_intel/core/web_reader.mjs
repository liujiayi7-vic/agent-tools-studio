import { normalizeTargetUrl, safeFetch } from './analyzer.mjs';

/**
 * 网页转 AI 专用干净 Markdown & 结构化表格提取引擎（零外部依赖 + 严格 SSRF 防护）
 * 专为 Claude / Cursor / n8n / Dify / 扣子工作流去除广告导航噪音、大幅节省 Token
 */

export function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&copy;/gi, '©')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveUrlSafe(href, baseUrl) {
  if (!href) return '';
  const trimmed = href.trim();
  if (/^(javascript:|mailto:|tel:|#)/i.test(trimmed)) return '';
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return '';
  }
}

function extractPageMetadata(html, finalUrl) {
  const getMeta = (attr, val) => {
    const rx1 = new RegExp(`<meta[^>]+${attr}=["']${val}["'][^>]+content=["']([^"']*)["']`, 'i');
    const rx2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${val}["']`, 'i');
    const m = html.match(rx1) || html.match(rx2);
    return m ? decodeHtmlEntities(m[1]).trim() : null;
  };

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const langMatch = html.match(/<html[^>]+lang=["']([^"']+)["']/i);
  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);

  return {
    title: titleMatch ? stripTags(titleMatch[1]).slice(0, 240) : getMeta('property', 'og:title'),
    description: getMeta('name', 'description') || getMeta('property', 'og:description'),
    author: getMeta('name', 'author') || getMeta('property', 'article:author'),
    publishedTime: getMeta('property', 'article:published_time') || getMeta('name', 'date'),
    language: langMatch ? langMatch[1].trim() : null,
    canonicalUrl: canonicalMatch ? resolveUrlSafe(canonicalMatch[1], finalUrl) : null,
  };
}

function extractStructuredTables(html) {
  const tables = [];
  const tableRx = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tm;
  while ((tm = tableRx.exec(html)) !== null && tables.length < 20) {
    const inner = tm[1];
    const rowRx = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    const rows = [];
    let rm;
    while ((rm = rowRx.exec(inner)) !== null) {
      const cellRx = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
      const cells = [];
      let isHeaderRow = false;
      let cm;
      while ((cm = cellRx.exec(rm[1])) !== null) {
        if (cm[1].toLowerCase() === 'th') isHeaderRow = true;
        cells.push(stripTags(cm[2]).replace(/\|/g, '\\|'));
      }
      if (cells.some((c) => c.length > 0)) {
        rows.push({ cells, isHeaderRow });
      }
    }
    if (rows.length >= 2) {
      const headers = rows[0].cells;
      const bodyRows = rows.slice(1).map((r) => headers.map((_, idx) => r.cells[idx] || ''));
      tables.push({ headers, rows: bodyRows });
    }
  }
  return tables;
}

function htmlTableToMarkdown(tableHtml) {
  const extracted = extractStructuredTables(`<table>${tableHtml}</table>`);
  if (extracted.length === 0) return '';
  const { headers, rows } = extracted[0];
  const sep = headers.map(() => '---');
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ];
  return `\n\n${lines.join('\n')}\n\n`;
}

export function htmlToCleanMarkdown(rawHtml, baseUrl, { mainContentOnly = true, includeLinks = true } = {}) {
  let html = String(rawHtml || '');

  // 移除非正文噪音区块
  html = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|canvas|iframe|template|head)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // 优先定位 <main> 或 <article> 主内容区（仅当主内容足够长时启用，防止误截断）
  let scope = html;
  if (mainContentOnly) {
    const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
    const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

    const candidate =
      mainMatch && stripTags(mainMatch[1]).length >= 120
        ? mainMatch[1]
        : articleMatch && stripTags(articleMatch[1]).length >= 120
          ? articleMatch[1]
          : bodyMatch
            ? bodyMatch[1]
            : html;

    // 去除页眉导航、侧边栏与页脚表单噪音
    scope = candidate.replace(/<(nav|footer|aside|form|dialog)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  }

  const tables = extractStructuredTables(scope);

  // 收集正文外链
  const links = [];
  const seenLinks = new Set();
  const linkRx = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lm;
  while ((lm = linkRx.exec(scope)) !== null && links.length < 40) {
    const resolved = resolveUrlSafe(lm[1], baseUrl);
    const text = stripTags(lm[2]).slice(0, 120);
    if (resolved && text && !seenLinks.has(resolved)) {
      seenLinks.add(resolved);
      links.push({ text, url: resolved });
    }
  }

  // 转换代码块（先用占位符保护换行）
  const codeBlocks = [];
  let md = scope.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const codeText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    const idx = codeBlocks.length;
    codeBlocks.push(`\n\n\`\`\`\n${codeText}\n\`\`\`\n\n`);
    return `\u0000PRE${idx}\u0000`;
  });

  // 表格转 GFM Markdown
  md = md.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, inner) => htmlTableToMarkdown(inner));

  // 标题 h1-h6
  md = md.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
    const text = stripTags(inner);
    return text ? `\n\n${'#'.repeat(Number(lvl))} ${text}\n\n` : '';
  });

  // 链接
  md = md.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const text = stripTags(inner);
    if (!text) return '';
    if (!includeLinks) return text;
    const resolved = resolveUrlSafe(href, baseUrl);
    return resolved ? `[${text}](${resolved})` : text;
  });

  // 行内强调与代码
  md = md
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner) => {
      const t = stripTags(inner);
      return t ? `**${t}**` : '';
    })
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner) => {
      const t = stripTags(inner);
      return t ? `*${t}*` : '';
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
      const t = stripTags(inner);
      return t ? `\`${t}\`` : '';
    });

  // 引用、列表、换行、段落与分割线
  md = md
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
      const text = stripTags(inner);
      return text ? `\n\n> ${text}\n\n` : '';
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
      const text = stripTags(inner);
      return text ? `\n- ${text}` : '';
    })
    .replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|header|ul|ol|dl|dt|dd)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');

  md = decodeHtmlEntities(md);

  // 还原代码块
  md = md.replace(/\u0000PRE(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || '');

  // 清理多余空白与空行
  md = md
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return { markdown: md, tables, links };
}

/**
 * 估算中英文混合文本的大模型 Token 消耗
 */
export function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  const cjkCount = (s.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const nonCjk = s.length - cjkCount;
  return Math.ceil(cjkCount * 1.1 + nonCjk / 4);
}

/**
 * 单网页转 AI 专用干净 Markdown 主入口
 */
export async function extractWebToMarkdown(rawUrl, options = {}) {
  const startedAt = Date.now();
  const timeoutMs = Math.min(Number(options.timeoutMs || 10_000), 20_000);
  const maxChars = Math.min(Number(options.maxChars || 40_000), 120_000);
  const allowLocalhostForTest = Boolean(options.allowLocalhostForTest);

  const target = normalizeTargetUrl(rawUrl, { allowLocalhostForTest });
  const res = await safeFetch(target.url, { timeoutMs, maxBytes: 1_200_000, allowLocalhostForTest });

  if (!res.ok) {
    throw Object.assign(new Error(`Target URL returned HTTP ${res.status}`), { status: 502 });
  }

  const rawHtml = res.text || '';
  const rawHtmlBytes = Buffer.byteLength(rawHtml, 'utf8');
  const metadata = extractPageMetadata(rawHtml, res.finalUrl);

  const { markdown: fullMarkdown, tables, links } = htmlToCleanMarkdown(rawHtml, res.finalUrl, {
    mainContentOnly: options.mainContentOnly !== false,
    includeLinks: options.includeLinks !== false,
  });

  const truncated = fullMarkdown.length > maxChars;
  const markdown = truncated ? `${fullMarkdown.slice(0, maxChars)}\n\n...[truncated]` : fullMarkdown;
  const markdownBytes = Buffer.byteLength(markdown, 'utf8');
  const noiseReductionPercent =
    rawHtmlBytes > 0 ? Math.max(0, Math.round((1 - markdownBytes / rawHtmlBytes) * 1000) / 10) : 0;

  return {
    url: target.url,
    finalUrl: res.finalUrl,
    httpStatus: res.status,
    metadata,
    markdown,
    truncated,
    stats: {
      rawHtmlBytes,
      markdownChars: markdown.length,
      estimatedTokens: estimateTokens(markdown),
      noiseReductionPercent,
      tableCount: tables.length,
      linkCount: links.length,
    },
    tables: options.includeTables === false ? undefined : tables,
    links: options.includeLinks === false ? undefined : links,
    extractedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
  };
}

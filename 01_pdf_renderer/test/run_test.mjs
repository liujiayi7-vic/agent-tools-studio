import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { markdownToHtml } from '../core/markdown.mjs';
import { buildDocumentHtml, calculateInvoiceTotals } from '../core/templates.mjs';
import { renderDocumentToPdf } from '../core/renderer.mjs';
import { createPdfServer } from '../adapters/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function extractPdfText(pdfBuffer) {
  const raw = pdfBuffer.toString('latin1');
  const objects = new Map();
  const objRegex = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)endobj/g;
  let m;
  while ((m = objRegex.exec(raw)) !== null) {
    const id = `${m[1]} ${m[2]}`;
    const body = m[3];
    const streamMatch = body.match(/stream\r?\n([\s\S]*?)\r?\nendstream/);
    let decoded = '';
    if (streamMatch) {
      const streamBytes = Buffer.from(streamMatch[1], 'latin1');
      if (/\/FlateDecode/.test(body)) {
        try {
          decoded = zlib.inflateSync(streamBytes).toString('latin1');
        } catch {
          decoded = streamBytes.toString('latin1');
        }
      } else {
        decoded = streamBytes.toString('latin1');
      }
    }
    objects.set(id, { body, decoded });
  }

  const cmaps = new Map();
  for (const [id, obj] of objects.entries()) {
    if (!obj.decoded.includes('begincmap')) continue;
    const map = new Map();
    for (const blk of obj.decoded.matchAll(/beginbfchar\s*([\s\S]*?)\s*endbfchar/g)) {
      for (const pair of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
        const uBuf = Buffer.from(pair[2], 'hex');
        map.set(pair[1].toLowerCase(), uBuf.swap16().toString('utf16le'));
      }
    }
    for (const blk of obj.decoded.matchAll(/beginbfrange\s*([\s\S]*?)\s*endbfrange/g)) {
      for (const rng of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
        const start = parseInt(rng[1], 16);
        const end = parseInt(rng[2], 16);
        let dst = parseInt(rng[3], 16);
        const width = rng[1].length;
        for (let c = start; c <= end; c++, dst++) {
          map.set(c.toString(16).padStart(width, '0'), String.fromCodePoint(dst));
        }
      }
    }
    cmaps.set(id, map);
  }

  const fontNameToCmap = new Map();
  for (const [fontObjId, obj] of objects.entries()) {
    const tuMatch = obj.body.match(/\/ToUnicode\s+(\d+\s+\d+)\s+R/);
    if (!tuMatch) continue;
    const cmap = cmaps.get(tuMatch[1]);
    if (!cmap) continue;
    const refPattern = new RegExp(`/([A-Za-z0-9_]+)\\s+${fontObjId.replace(' ', '\\s+')}\\s+R`, 'g');
    for (const [, parent] of objects.entries()) {
      for (const fm of parent.body.matchAll(refPattern)) {
        fontNameToCmap.set(fm[1], cmap);
      }
    }
  }

  const out = [];
  for (const [, obj] of objects.entries()) {
    if (!obj.decoded || obj.decoded.includes('begincmap')) continue;
    if (!obj.decoded.includes('Tj') && !obj.decoded.includes('TJ')) continue;
    let currentCmap = null;
    for (const line of obj.decoded.split(/\r?\n/)) {
      const tfMatch = line.match(/\/([A-Za-z0-9_]+)\s+[\d.]+\s+Tf/);
      if (tfMatch) currentCmap = fontNameToCmap.get(tfMatch[1]) || null;
      if (!line.includes('Tj') && !line.includes('TJ')) continue;

      let lineTxt = '';
      for (const hc of line.matchAll(/<([0-9a-fA-F]+)>/g)) {
        const hex = hc[1].toLowerCase();
        if (currentCmap) {
          const keyLen = currentCmap.keys().next().value?.length || 4;
          for (let i = 0; i + keyLen <= hex.length; i += keyLen) {
            lineTxt += currentCmap.get(hex.slice(i, i + keyLen)) || '';
          }
        } else {
          lineTxt += Buffer.from(hex, 'hex').toString('utf8');
        }
      }
      for (const pm of line.matchAll(/\(([^()]*)\)/g)) {
        lineTxt += pm[1];
      }
      if (lineTxt) out.push(lineTxt);
    }
  }
  return out.join('');
}

async function main() {
  console.log('=== [Tool 1] Agent PDF Studio 端到端测试开始 ===');

  // 1. Markdown 安全转义与 GFM 表格测试
  const mdHtml = markdownToHtml('# 标题\n\n<script>alert("xss")</script>\n\n| A | B |\n|---|---|\n| 1 | **2** |');
  assert.ok(!mdHtml.includes('<script>'), 'XSS script tag must be escaped');
  assert.ok(mdHtml.includes('&lt;script&gt;'), 'Escaped script entity expected');
  assert.ok(mdHtml.includes('<table>') && mdHtml.includes('<strong>2</strong>'), 'GFM table and bold expected');
  console.log('  [PASS] 1. Markdown 安全转义与表格渲染');

  // 2. 报价单精确算账测试
  const totals = calculateInvoiceTotals({
    currency: 'CNY',
    discount: 160,
    taxRate: 0.06,
    items: [
      { name: 'AI 工作流定制', quantity: 2, unitPrice: 1500 },
      { name: '月度监控托管', quantity: 3, unitPrice: 120 },
    ],
  });
  assert.equal(totals.subtotal, 3360);
  assert.equal(totals.taxAmount, 192);
  assert.equal(totals.total, 3392);

  // 2b. 分项折扣 + 整单折扣 + 税额联合精确核算
  const itemizedTotals = calculateInvoiceTotals({
    currency: 'USD',
    discountRate: 0.05,
    taxRate: 0.1,
    items: [
      { name: 'Gateway Hardware', quantity: 10, unitPrice: 100, discountRate: 0.1 }, // gross 1000, disc 100 -> 900
      { name: 'Setup Fee', quantity: 1, unitPrice: 200, discount: 50 }, // gross 200, disc 50 -> 150
      { name: 'Cable Pack', quantity: 5, unitPrice: 30 }, // gross 150 -> 150
    ],
  });
  assert.equal(itemizedTotals.hasItemDiscounts, true);
  assert.equal(itemizedTotals.itemsGross, 1350);
  assert.equal(itemizedTotals.itemDiscountTotal, 150);
  assert.equal(itemizedTotals.subtotal, 1200);
  assert.equal(itemizedTotals.discount, 60); // 5% of 1200
  assert.equal(itemizedTotals.taxableSubtotal, 1140);
  assert.equal(itemizedTotals.taxAmount, 114);
  assert.equal(itemizedTotals.total, 1254);

  // 2c. 十进制 HALF_UP 税额舍入 ($40.15 × 10% = $4.015 -> $4.02) 与 高精度单价 ($0.3333 × 1000 = $333.30)
  const halfUpTax = calculateInvoiceTotals({
    currency: 'USD',
    taxRate: 0.1,
    items: [{ name: 'Rounding Precision Test', quantity: 1, unitPrice: 40.15 }],
  });
  assert.equal(halfUpTax.taxAmount, 4.02, '40.15 * 0.10 must round HALF_UP to 4.02');
  assert.equal(halfUpTax.total, 44.17);
  assert.equal(halfUpTax.roundingRule, 'HALF_UP');

  const microPriceData = {
    invoiceNumber: 'QT-PRECISION-001',
    currency: 'USD',
    taxRate: 0,
    items: [{ name: 'API Token Unit', quantity: 1000, unitPrice: 0.3333 }],
  };
  const microHtml = buildDocumentHtml({ template: 'invoice', invoiceData: microPriceData }).html;
  assert.ok(microHtml.includes('$0.3333'), 'Unit price HTML must preserve $0.3333');
  assert.ok(microHtml.includes('$333.30'), 'Line total HTML must render $333.30');
  assert.ok(!microHtml.includes('>$0.33<'), 'Unit price must NOT truncate $0.3333 to $0.33');
  console.log('  [PASS] 2. 报价单自动算账精确无误 (含分项折扣、HALF_UP $40.15×10%=$4.02 与 $0.3333 单价精度)');

  // 3. 真实二进制 PDF 生成（中英双语商业报告）
  const reportPdf = await renderDocumentToPdf({
    template: 'report',
    title: '2026 AI Agent 工具市场调研报告',
    subtitle: 'Agent PDF Studio 自动化渲染实测样本',
    author: 'Agent Tools Studio',
    accentColor: '#1d4ed8',
    watermark: 'SAMPLE',
    markdown: `## 核心发现\n\n本 PDF 由 **Agent PDF Studio** 直接从 Markdown 渲染生成，原生支持中英文混排、表格与代码块。\n\n| 渠道 | 计费模式 | 适合场景 |\n| --- | --- | --- |\n| Apify Store | Pay-Per-Event | 海外 AI Agent 自动调用 |\n| 魔搭 MCP / 扣子 | 免费试用 + API Key | 国内工作流与智能体 |\n\n> 该文件已通过本机真实渲染内核验证。`,
  });
  assert.ok(reportPdf.pdfBuffer.subarray(0, 5).equals(Buffer.from('%PDF-')), 'Must start with %PDF- magic bytes');
  assert.ok(reportPdf.sizeBytes > 5000, `Unexpectedly tiny PDF: ${reportPdf.sizeBytes}`);
  fs.writeFileSync(path.join(__dirname, 'sample_report.pdf'), reportPdf.pdfBuffer);
  console.log(`  [PASS] 3. 真实中英双语报告 PDF 生成成功 (${reportPdf.sizeBytes} bytes, engine=${reportPdf.engine})`);

  // 4. 真实二进制 PDF 生成（自动算账商业报价单）
  const invoicePdf = await renderDocumentToPdf({
    template: 'invoice',
    title: 'INV-2026-001',
    invoiceData: {
      invoiceNumber: 'INV-2026-001',
      documentType: 'COMMERCIAL QUOTE / 商业报价单',
      currency: 'USD',
      taxRate: 0.08,
      seller: { name: 'Agent Tools Studio', email: 'billing@example.com' },
      buyer: { name: 'Alex Chen', company: 'Northstar AI Inc.' },
      items: [
        { name: 'MCP Server Deployment', description: 'Production Docker & Billing', quantity: 1, unitPrice: 1200 },
        { name: 'Monthly Quota Pack (10k calls)', quantity: 2, unitPrice: 99 },
      ],
      notes: 'Thank you for your business.',
    },
  });
  assert.ok(invoicePdf.pdfBuffer.subarray(0, 5).equals(Buffer.from('%PDF-')), 'Invoice must be valid PDF');
  assert.equal(invoicePdf.invoiceSummary.total, 1509.84);
  fs.writeFileSync(path.join(__dirname, 'sample_invoice.pdf'), invoicePdf.pdfBuffer);
  console.log(`  [PASS] 4. 真实商业报价单 PDF 生成成功 (${invoicePdf.sizeBytes} bytes, total=$1,509.84)`);

  // 4b. 含 `#` 目录路径渲染 + 二进制 PDF 正文提取断言（防回退输出目录页）+ $0.3333/$40.15 端到端 PDF 验证
  const hashParentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf#hash_dir_'));
  try {
    const hashPdf = await renderDocumentToPdf({
      template: 'invoice',
      title: 'QT-HASH-2026-999',
      tmpBaseDir: hashParentDir,
      invoiceData: {
        invoiceNumber: 'QT-HASH-2026-999',
        locale: 'en',
        currency: 'USD',
        taxRate: 0.1,
        items: [
          { name: 'Micro-Priced Telemetry Unit', quantity: 1000, unitPrice: 0.3333 },
          { name: 'Precision Rounding Audit Item', quantity: 1, unitPrice: 40.15 },
        ],
      },
    });
    assert.equal(hashPdf.invoiceSummary.subtotal, 373.45);
    assert.equal(hashPdf.invoiceSummary.taxAmount, 37.35); // 373.45 * 0.1 = 37.345 -> HALF_UP = 37.35
    assert.equal(hashPdf.invoiceSummary.total, 410.8);
    const extracted = extractPdfText(hashPdf.pdfBuffer);
    assert.ok(!extracted.includes('Index of'), 'Must never render directory listing page on # path');
    assert.ok(extracted.includes('QT-HASH-2026-999'), 'PDF body must contain invoiceNumber QT-HASH-2026-999');
    assert.ok(extracted.includes('$0.3333'), 'PDF body must preserve unit price $0.3333');
    assert.ok(extracted.includes('$333.30'), 'PDF body must contain line total $333.30');
    assert.ok(extracted.includes('$37.35'), 'PDF body must contain HALF_UP tax $37.35');
    console.log('  [PASS] 4b. 含 # 临时目录渲染 + PDF 正文提取验证 ($0.3333 / $333.30 / HALF_UP) 通过');
  } finally {
    fs.rmSync(hashParentDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  // 4c. 折扣率 (2.55%) 与税率 (8.875%) PDF 正文提取与纸面复算一致性验证
  const pctDiscPdf = await renderDocumentToPdf({
    template: 'invoice',
    title: 'QT-RATE-DISC-255',
    invoiceData: {
      invoiceNumber: 'QT-RATE-DISC-255',
      locale: 'en',
      currency: 'USD',
      discountRate: 0.0255,
      taxRate: 0.08875,
      items: [
        { name: 'Line Discount Rate Precision Item', quantity: 1, unitPrice: 10000, discountRate: 0.0255 },
      ],
    },
  });
  const pctDiscText = extractPdfText(pctDiscPdf.pdfBuffer);
  // 从 PDF 正文提取展示出来的费率字符串并独立 HALF_UP 复算
  const lineRateMatch = pctDiscText.match(/\(([0-9]+(?:\.[0-9]+)?)%\)/);
  assert.ok(lineRateMatch, 'PDF body must show percentage rate');
  assert.equal(lineRateMatch[1], '2.55', 'PDF must print exact 2.55% (not 2.5%)');
  const orderRateMatch = pctDiscText.match(/Order\s*Discount\s*\(([0-9]+(?:\.[0-9]+)?)%\)/);
  assert.ok(orderRateMatch && orderRateMatch[1] === '2.55', 'Order discount rate must print exact 2.55%');
  const taxRateMatch = pctDiscText.match(/Tax\s*\(([0-9]+(?:\.[0-9]+)?)%\)/);
  assert.ok(taxRateMatch && taxRateMatch[1] === '8.875', 'Tax rate must print exact 8.875% (not 8.88%)');
  assert.ok(pctDiscText.includes('-$255.00'), 'Line discount $10,000 * 2.55% must equal $255.00');
  // 纸面独立复算验证：10000 * 2.55% = 255 -> subtotal = 9745; 9745 * 2.55% = 248.4975 -> 248.50; taxable = 9496.50; 9496.50 * 8.875% = 842.814375 -> 842.81
  assert.ok(pctDiscText.includes('-$248.50'), 'Order discount $9,745 * 2.55% HALF_UP must equal $248.50');
  assert.ok(pctDiscText.includes('$842.81'), 'Tax $9,496.50 * 8.875% HALF_UP must equal $842.81');
  assert.ok(pctDiscText.includes('$10,339.31'), 'Total must equal $10,339.31');
  console.log('  [PASS] 4c. 折扣率 2.55% 与税率 8.875% PDF 正文提取与纸面复算零误差通过');

  // 5. 启动 HTTP 服务进行全链路验证（MCP + REST + 文件下载 + 额度限制 + 付费 Key 扣点）
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-studio-test-'));
  const creemSecret = 'whsec_test_pdf_secret_2026';
  const { server } = createPdfServer({
    dataDir: tmpDataDir,
    keyStoreOptions: {
      authMode: 'freemium',
      freeDailyLimit: 2,
      adminToken: 'test-admin-secret',
    },
    creemOptions: {
      webhookSecret: creemSecret,
      products: [
        { id: 'prod_pdf_500', name: 'Starter 500 PDFs', priceLabel: '$9', credits: 500, type: 'one_time' },
        { id: 'prod_pdf_sub', name: 'Pro Monthly', priceLabel: '$29/mo', credits: 3000, type: 'subscription' },
      ],
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 5a. Health & OpenAPI
    const health = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(health.status, 'ok');
    const openapi = await (await fetch(`${baseUrl}/openapi.json`)).json();
    assert.equal(openapi.openapi, '3.1.0');
    assert.ok(openapi.paths['/v1/render-pdf'] && openapi.paths['/v1/render-invoice']);
    console.log('  [PASS] 5a. /health 与 /openapi.json 校验通过');

    // 5b. MCP initialize + tools/list
    const initRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
    });
    assert.ok(initRes.headers.get('mcp-session-id'), 'MCP session header expected');
    const initJson = await initRes.json();
    assert.equal(initJson.result.serverInfo.name, 'agent-pdf-studio');

    const listJson = await (
      await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      })
    ).json();
    assert.equal(listJson.result.tools.length, 2);
    console.log('  [PASS] 5b. MCP Streamable HTTP 握手与 tools/list 通过');

    // 5c. MCP tools/call（消耗第 1 次免费额度）并下载 pdfUrl
    const mcpCall = await (
      await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'render_pdf_from_markdown',
            arguments: { title: 'MCP Test', markdown: '# Hello from MCP\n\nWorks cleanly.' },
          },
        }),
      })
    ).json();
    assert.equal(mcpCall.result.isError, false);
    const pdfUrl = mcpCall.result.structuredContent.pdfUrl;
    assert.ok(pdfUrl.startsWith(`${baseUrl}/files/`));

    const dlRes = await fetch(pdfUrl);
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('content-type'), 'application/pdf');
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.ok(dlBuf.subarray(0, 5).equals(Buffer.from('%PDF-')));
    console.log('  [PASS] 5c. MCP tools/call 渲染并成功通过 pdfUrl 下载真实 PDF');

    // 5d. REST 调用消耗第 2 次免费额度，第 3 次应触发 429
    const rest2 = await fetch(`${baseUrl}/v1/render-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ name: 'Test', quantity: 1, unitPrice: 10 }] }),
    });
    assert.equal(rest2.status, 200);

    const rest3 = await fetch(`${baseUrl}/v1/render-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ name: 'Over limit', quantity: 1, unitPrice: 10 }] }),
    });
    assert.equal(rest3.status, 429);
    console.log('  [PASS] 5d. 免费额度超限自动拦截 (HTTP 429)');

    // 5e. 管理员发卡生成付费 Key，携带 Key 放行并准确扣点
    const keyRes = await (
      await fetch(`${baseUrl}/admin/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': 'test-admin-secret' },
        body: JSON.stringify({ label: 'buyer-test', credits: 5 }),
      })
    ).json();
    assert.ok(keyRes.apiKey);

    const paidRes = await (
      await fetch(`${baseUrl}/v1/render-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': keyRes.apiKey },
        body: JSON.stringify({ items: [{ name: 'Paid Item', quantity: 2, unitPrice: 50 }] }),
      })
    ).json();
    assert.equal(paidRes.ok, true);
    assert.equal(paidRes.billing.remainingCredits, 4);
    console.log('  [PASS] 5e. 付费 API Key 鉴权放行与点数扣减 (5 -> 4)');

    // 5f. Creem /pricing 页面 + 错误签名拦截 + 合法签名 checkout.completed 自动发卡 + 幂等防重放 + subscription.paid 自动续充 + /billing/success 展示 Key
    const pricingHtml = await (await fetch(`${baseUrl}/pricing`)).text();
    assert.ok(pricingHtml.includes('Starter 500 PDFs') && pricingHtml.includes('Buy with Creem'));

    const signCreem = (rawStr) => crypto.createHmac('sha256', creemSecret).update(Buffer.from(rawStr, 'utf8')).digest('hex');

    // 错误签名必须拦截 401
    const badSigRes = await fetch(`${baseUrl}/webhooks/creem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'creem-signature': '0'.repeat(64) },
      body: JSON.stringify({ id: 'evt_bad', eventType: 'checkout.completed', object: {} }),
    });
    assert.equal(badSigRes.status, 401);

    // 合法签名 checkout.completed -> 自动签发 500 点 Key
    const checkoutPayload = JSON.stringify({
      id: 'evt_pdf_001',
      eventType: 'checkout.completed',
      object: {
        id: 'ch_pdf_001',
        request_id: 'ord_pdf_demo',
        product: { id: 'prod_pdf_500' },
        customer: { email: 'alice@startup.io' },
        subscription: { id: 'sub_pdf_999' },
        units: 1,
      },
    });
    const wh1 = await (
      await fetch(`${baseUrl}/webhooks/creem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'creem-signature': signCreem(checkoutPayload) },
        body: checkoutPayload,
      })
    ).json();
    assert.equal(wh1.ok, true);
    assert.ok(wh1.result.apiKey.startsWith('pdfk_'));
    assert.equal(wh1.result.remainingCredits, 500);

    // 相同 event.id 重试 -> 幂等不重复加点数
    const wh1Dup = await (
      await fetch(`${baseUrl}/webhooks/creem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'creem-signature': signCreem(checkoutPayload) },
        body: checkoutPayload,
      })
    ).json();
    assert.equal(wh1Dup.duplicate, true);
    assert.equal(wh1Dup.result.apiKey, wh1.result.apiKey);

    // 付款成功跳转页立即展示新签发的 API Key
    const successHtml = await (await fetch(`${baseUrl}/billing/success?order=ord_pdf_demo`)).text();
    assert.ok(successHtml.includes(wh1.result.apiKey), 'Success page must display issued API key');

    // 用 Creem 自动签发的 Key 立即调用渲染 PDF -> 500 -> 499
    const creemCall = await (
      await fetch(`${baseUrl}/v1/render-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': wh1.result.apiKey },
        body: JSON.stringify({ items: [{ name: 'Creem Verified', quantity: 1, unitPrice: 9 }] }),
      })
    ).json();
    assert.equal(creemCall.ok, true);
    assert.equal(creemCall.billing.remainingCredits, 499);

    // 模拟下个月 subscription.paid -> 自动给同一个 Key 续充 500 点 -> 499 + 500 = 999
    const subPayload = JSON.stringify({
      id: 'evt_pdf_sub_002',
      eventType: 'subscription.paid',
      object: {
        id: 'sub_pdf_999',
        product: { id: 'prod_pdf_500' },
        customer: { email: 'alice@startup.io' },
      },
    });
    const wh2 = await (
      await fetch(`${baseUrl}/webhooks/creem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'creem-signature': signCreem(subPayload) },
        body: subPayload,
      })
    ).json();
    assert.equal(wh2.ok, true);
    assert.equal(wh2.result.apiKey, wh1.result.apiKey);
    assert.equal(wh2.result.remainingCredits, 999);
    console.log('  [PASS] 5f. Creem 全自动闭环通过（验签拦截 + 自动发卡 + 幂等防重放 + 秒领页 + 订阅续充 499->999）');
  } finally {
    server.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }

  console.log('=== [Tool 1] 全部 9 项验收全部通过 ===\n');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

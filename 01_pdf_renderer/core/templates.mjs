import { escapeHtml, markdownToHtml, sanitizeRawHtml } from './markdown.mjs';

const FONT_STACK = `'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Inter', 'Segoe UI', Arial, sans-serif`;
const SERIF_STACK = `'Noto Serif CJK SC', 'Songti SC', 'SimSun', Georgia, 'Times New Roman', serif`;
const MONO_STACK = `'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace`;

function safeColor(color, fallback = '#1d4ed8') {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(color || '')) ? color : fallback;
}

function formatMoney(amount, currency = 'USD') {
  const num = Number(amount || 0);
  const symbolMap = { USD: '$', CNY: '¥', RMB: '¥', EUR: '€', GBP: '£', HKD: 'HK$', JPY: '¥' };
  const sym = symbolMap[String(currency || 'USD').toUpperCase()] || `${currency} `;
  return `${sym}${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * 精确计算报价单/发票金额，解决大模型自己算账容易出错的痛点
 */
export function calculateInvoiceTotals(invoiceData = {}) {
  const items = Array.isArray(invoiceData.items) ? invoiceData.items : [];
  const normalizedItems = items.map((item, idx) => {
    const qty = Number(item.quantity ?? 1);
    const unitPrice = Number(item.unitPrice ?? 0);
    const lineTotal = Math.round(qty * unitPrice * 100) / 100;
    return {
      index: idx + 1,
      name: String(item.name || `Item ${idx + 1}`),
      description: String(item.description || ''),
      quantity: qty,
      unitPrice,
      lineTotal,
    };
  });

  const subtotal = Math.round(normalizedItems.reduce((acc, it) => acc + it.lineTotal, 0) * 100) / 100;
  const discount = Math.round(Number(invoiceData.discount || 0) * 100) / 100;
  const taxable = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
  const taxRate = Number(invoiceData.taxRate || 0); // 例如 0.06 代表 6%
  const taxAmount = Math.round(taxable * taxRate * 100) / 100;
  const total = Math.round((taxable + taxAmount) * 100) / 100;

  return {
    items: normalizedItems,
    subtotal,
    discount,
    taxRate,
    taxAmount,
    total,
    currency: String(invoiceData.currency || 'USD').toUpperCase(),
  };
}

function buildInvoiceBody(invoiceData = {}, accentColor = '#1d4ed8') {
  const calc = calculateInvoiceTotals(invoiceData);
  const seller = invoiceData.seller || {};
  const buyer = invoiceData.buyer || {};
  const docTitle = invoiceData.documentType || 'INVOICE / 商业报价单';

  const rowsHtml = calc.items
    .map(
      (it) => `
      <tr>
        <td class="num">${it.index}</td>
        <td>
          <div class="item-name">${escapeHtml(it.name)}</div>
          ${it.description ? `<div class="item-desc">${escapeHtml(it.description)}</div>` : ''}
        </td>
        <td class="num">${it.quantity}</td>
        <td class="num">${formatMoney(it.unitPrice, calc.currency)}</td>
        <td class="num strong">${formatMoney(it.lineTotal, calc.currency)}</td>
      </tr>`
    )
    .join('');

  return `
    <div class="inv-header">
      <div>
        <div class="inv-badge" style="color:${accentColor};">${escapeHtml(docTitle)}</div>
        <h1 class="inv-brand">${escapeHtml(seller.name || 'Service Provider')}</h1>
        ${seller.address ? `<div class="muted">${escapeHtml(seller.address)}</div>` : ''}
        ${seller.email ? `<div class="muted">${escapeHtml(seller.email)}</div>` : ''}
        ${seller.taxId ? `<div class="muted">Tax ID / 税号: ${escapeHtml(seller.taxId)}</div>` : ''}
      </div>
      <div class="inv-meta">
        <div><span>No. / 编号:</span> <strong>${escapeHtml(invoiceData.invoiceNumber || 'INV-0001')}</strong></div>
        <div><span>Issue Date / 日期:</span> ${escapeHtml(invoiceData.issueDate || new Date().toISOString().slice(0, 10))}</div>
        ${invoiceData.dueDate ? `<div><span>Due Date / 到期日:</span> ${escapeHtml(invoiceData.dueDate)}</div>` : ''}
        <div><span>Currency / 币种:</span> ${escapeHtml(calc.currency)}</div>
      </div>
    </div>

    <div class="inv-bill-to">
      <div class="section-label">BILL TO / 客户信息</div>
      <div class="buyer-name">${escapeHtml(buyer.name || 'Client')}</div>
      ${buyer.company ? `<div class="muted">${escapeHtml(buyer.company)}</div>` : ''}
      ${buyer.address ? `<div class="muted">${escapeHtml(buyer.address)}</div>` : ''}
      ${buyer.email ? `<div class="muted">${escapeHtml(buyer.email)}</div>` : ''}
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th class="num" style="width:42px;">#</th>
          <th>Item / 项目明细</th>
          <th class="num" style="width:72px;">Qty</th>
          <th class="num" style="width:110px;">Unit Price</th>
          <th class="num" style="width:120px;">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="5" class="muted">No line items provided.</td></tr>'}
      </tbody>
    </table>

    <div class="inv-summary">
      <div class="sum-row"><span>Subtotal / 小计</span><span>${formatMoney(calc.subtotal, calc.currency)}</span></div>
      ${calc.discount > 0 ? `<div class="sum-row"><span>Discount / 折扣</span><span>-${formatMoney(calc.discount, calc.currency)}</span></div>` : ''}
      ${calc.taxRate > 0 ? `<div class="sum-row"><span>Tax (${(calc.taxRate * 100).toFixed(2)}%) / 税费</span><span>${formatMoney(calc.taxAmount, calc.currency)}</span></div>` : ''}
      <div class="sum-row total" style="border-top:2px solid ${accentColor};color:${accentColor};">
        <span>Total / 合计</span>
        <span>${formatMoney(calc.total, calc.currency)}</span>
      </div>
    </div>

    ${invoiceData.paymentInstructions ? `<div class="inv-notes"><strong>Payment Instructions / 付款说明：</strong><p>${escapeHtml(invoiceData.paymentInstructions)}</p></div>` : ''}
    ${invoiceData.notes ? `<div class="inv-notes"><strong>Notes / 备注：</strong><p>${escapeHtml(invoiceData.notes)}</p></div>` : ''}
  `;
}

/**
 * 构建完整、高颜值的商用打印 HTML 文档
 */
export function buildDocumentHtml(options = {}) {
  const template = ['report', 'invoice', 'resume', 'contract'].includes(options.template)
    ? options.template
    : 'report';
  const accentColor = safeColor(options.accentColor, template === 'contract' ? '#111827' : '#1d4ed8');
  const title = String(options.title || (template === 'invoice' ? 'Commercial Invoice' : 'Document'));
  const subtitle = String(options.subtitle || '');
  const author = String(options.author || '');
  const dateStr = String(options.date || new Date().toISOString().slice(0, 10));
  const footerText = String(options.footerText || '');
  const watermark = String(options.watermark || '');

  let bodyHtml = '';
  let invoiceSummary = null;

  if (template === 'invoice' && options.invoiceData) {
    invoiceSummary = calculateInvoiceTotals(options.invoiceData);
    bodyHtml = buildInvoiceBody(options.invoiceData, accentColor);
  } else if (options.html) {
    bodyHtml = sanitizeRawHtml(options.html);
  } else {
    bodyHtml = markdownToHtml(options.markdown || '');
  }

  let headerBlock = '';
  if (template === 'report' && (options.title || subtitle || author)) {
    headerBlock = `
      <header class="doc-header report-header" style="border-left: 5px solid ${accentColor};">
        <div class="doc-kicker" style="color:${accentColor};">${escapeHtml(options.kicker || 'EXECUTIVE REPORT')}</div>
        <h1 class="doc-title">${escapeHtml(title)}</h1>
        ${subtitle ? `<p class="doc-subtitle">${escapeHtml(subtitle)}</p>` : ''}
        <div class="doc-meta">
          ${author ? `<span>${escapeHtml(author)}</span>` : ''}
          <span>${escapeHtml(dateStr)}</span>
        </div>
      </header>`;
  } else if (template === 'resume' && (options.title || subtitle || author)) {
    headerBlock = `
      <header class="doc-header resume-header" style="border-bottom: 2px solid ${accentColor};">
        <h1 class="doc-title">${escapeHtml(title)}</h1>
        ${subtitle ? `<div class="doc-subtitle">${escapeHtml(subtitle)}</div>` : ''}
        ${author ? `<div class="doc-meta">${escapeHtml(author)}</div>` : ''}
      </header>`;
  } else if (template === 'contract' && options.title) {
    headerBlock = `
      <header class="doc-header contract-header">
        <h1 class="doc-title">${escapeHtml(title)}</h1>
        ${subtitle ? `<div class="doc-subtitle">${escapeHtml(subtitle)}</div>` : ''}
        <div class="doc-meta">Effective Date / 日期: ${escapeHtml(dateStr)}</div>
      </header>`;
  }

  const signatureBlock =
    template === 'contract' && options.includeSignatureBlock !== false
      ? `
      <section class="sig-grid">
        <div class="sig-box">
          <div class="sig-label">${escapeHtml(options.partyA || 'Party A / 甲方')}</div>
          <div class="sig-line"></div>
          <div class="sig-meta">Signature & Date / 签章与日期</div>
        </div>
        <div class="sig-box">
          <div class="sig-label">${escapeHtml(options.partyB || 'Party B / 乙方')}</div>
          <div class="sig-line"></div>
          <div class="sig-meta">Signature & Date / 签章与日期</div>
        </div>
      </section>`
      : '';

  const baseFont = template === 'contract' ? SERIF_STACK : FONT_STACK;

  const fullHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  @page {
    size: ${options.pageSize === 'Letter' ? 'Letter' : 'A4'} ${options.landscape ? 'landscape' : 'portrait'};
    margin: 18mm 16mm 20mm 16mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: ${baseFont};
    color: #1f2937;
    font-size: ${template === 'resume' ? '10.2pt' : '10.8pt'};
    line-height: 1.68;
    margin: 0;
    padding: 0;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .watermark {
    position: fixed;
    top: 44%;
    left: 15%;
    width: 70%;
    text-align: center;
    font-size: 56pt;
    font-weight: 700;
    color: rgba(148, 163, 184, 0.14);
    transform: rotate(-30deg);
    pointer-events: none;
    z-index: 0;
  }
  .doc-container {
    position: relative;
    z-index: 1;
  }
  .report-header {
    padding: 6px 0 6px 18px;
    margin-bottom: 24px;
  }
  .doc-kicker {
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    margin-bottom: 6px;
  }
  .doc-title {
    margin: 0 0 6px 0;
    font-size: ${template === 'resume' ? '20pt' : '22pt'};
    line-height: 1.25;
    color: #0f172a;
    font-weight: 700;
  }
  .doc-subtitle {
    margin: 0 0 10px 0;
    font-size: 11.5pt;
    color: #475569;
  }
  .doc-meta {
    display: flex;
    gap: 16px;
    font-size: 9.2pt;
    color: #64748b;
  }
  .resume-header {
    padding-bottom: 12px;
    margin-bottom: 18px;
  }
  .contract-header {
    text-align: center;
    padding-bottom: 16px;
    margin-bottom: 24px;
    border-bottom: 1px solid #cbd5e1;
  }
  .contract-header .doc-meta { justify-content: center; }

  h1, h2, h3, h4 {
    color: #0f172a;
    page-break-after: avoid;
    break-after: avoid;
  }
  h2 {
    font-size: 14pt;
    margin: 22px 0 10px 0;
    padding-bottom: 5px;
    border-bottom: 1px solid #e2e8f0;
    color: ${accentColor};
  }
  h3 {
    font-size: 11.8pt;
    margin: 16px 0 8px 0;
  }
  p { margin: 0 0 10px 0; }
  ul, ol { margin: 0 0 12px 0; padding-left: 22px; }
  li { margin-bottom: 4px; }
  a { color: ${accentColor}; text-decoration: none; }
  hr { border: none; border-top: 1px solid #e2e8f0; margin: 18px 0; }
  blockquote {
    margin: 14px 0;
    padding: 10px 14px;
    background: #f8fafc;
    border-left: 4px solid ${accentColor};
    color: #334155;
    border-radius: 0 6px 6px 0;
  }
  blockquote p:last-child { margin-bottom: 0; }
  code {
    font-family: ${MONO_STACK};
    font-size: 0.9em;
    background: #f1f5f9;
    padding: 1px 5px;
    border-radius: 4px;
    color: #0f172a;
  }
  pre {
    background: #0f172a;
    color: #f8fafc;
    padding: 12px 14px;
    border-radius: 8px;
    overflow-x: auto;
    font-size: 8.8pt;
    line-height: 1.5;
    page-break-inside: avoid;
  }
  pre code { background: transparent; color: inherit; padding: 0; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 14px 0 18px 0;
    font-size: 9.6pt;
    page-break-inside: auto;
  }
  tr { page-break-inside: avoid; }
  th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 600;
    text-align: left;
    padding: 8px 10px;
    border-bottom: 2px solid #cbd5e1;
  }
  td {
    padding: 8px 10px;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
  }
  tbody tr:nth-child(even) { background: #fafafa; }

  /* Invoice specific */
  .inv-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2px solid #e2e8f0;
    padding-bottom: 18px;
    margin-bottom: 20px;
  }
  .inv-badge { font-size: 9pt; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
  .inv-brand { margin: 4px 0 6px 0; font-size: 19pt; color: #0f172a; }
  .inv-meta { text-align: right; font-size: 9.5pt; line-height: 1.8; color: #334155; }
  .inv-meta span { color: #64748b; }
  .inv-bill-to {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 12px 16px;
    margin-bottom: 20px;
  }
  .section-label { font-size: 8pt; font-weight: 700; letter-spacing: 0.08em; color: #64748b; margin-bottom: 4px; }
  .buyer-name { font-size: 12pt; font-weight: 700; color: #0f172a; }
  .muted { color: #64748b; font-size: 9.2pt; }
  .inv-table .num { text-align: right; white-space: nowrap; }
  .item-name { font-weight: 600; color: #0f172a; }
  .item-desc { font-size: 8.8pt; color: #64748b; margin-top: 2px; }
  .strong { font-weight: 600; }
  .inv-summary {
    width: 280px;
    margin-left: auto;
    margin-top: 12px;
  }
  .sum-row {
    display: flex;
    justify-content: space-between;
    padding: 6px 0;
    font-size: 10pt;
    color: #334155;
  }
  .sum-row.total {
    margin-top: 6px;
    padding-top: 10px;
    font-size: 12.5pt;
    font-weight: 700;
  }
  .inv-notes {
    margin-top: 22px;
    padding-top: 12px;
    border-top: 1px dashed #cbd5e1;
    font-size: 9.2pt;
    color: #475569;
  }

  /* Contract signatures */
  .sig-grid {
    display: flex;
    justify-content: space-between;
    gap: 32px;
    margin-top: 42px;
    page-break-inside: avoid;
  }
  .sig-box { flex: 1; }
  .sig-label { font-weight: 700; margin-bottom: 42px; }
  .sig-line { border-bottom: 1px solid #334155; margin-bottom: 6px; }
  .sig-meta { font-size: 8.5pt; color: #64748b; }

  .doc-footer {
    margin-top: 28px;
    padding-top: 10px;
    border-top: 1px solid #e2e8f0;
    font-size: 8.5pt;
    color: #94a3b8;
    text-align: center;
  }
</style>
</head>
<body>
  ${watermark ? `<div class="watermark">${escapeHtml(watermark)}</div>` : ''}
  <div class="doc-container">
    ${headerBlock}
    <main>${bodyHtml}</main>
    ${signatureBlock}
    ${footerText ? `<footer class="doc-footer">${escapeHtml(footerText)}</footer>` : ''}
  </div>
</body>
</html>`;

  return { html: fullHtml, template, invoiceSummary };
}

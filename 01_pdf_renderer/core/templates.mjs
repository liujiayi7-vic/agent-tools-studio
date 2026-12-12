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

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function toFinite(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function clamp(num, min, max) {
  return Math.min(Math.max(num, min), max);
}

/**
 * 精确计算报价单/发票金额（支持分项固定折扣、分项比例折扣、整单折扣与税率），解决大模型自己算账容易出错的痛点
 */
export function calculateInvoiceTotals(invoiceData = {}) {
  const items = Array.isArray(invoiceData.items) ? invoiceData.items : [];
  let hasItemDiscounts = false;

  const normalizedItems = items.map((item, idx) => {
    const qty = Math.max(0, toFinite(item.quantity ?? 1, 1));
    const unitPrice = Math.max(0, toFinite(item.unitPrice ?? 0, 0));
    const lineGross = round2(qty * unitPrice);

    let itemDiscount = 0;
    let itemDiscountRate = 0;
    if (item.discount !== undefined && item.discount !== null && toFinite(item.discount, 0) > 0) {
      itemDiscount = round2(clamp(toFinite(item.discount, 0), 0, lineGross));
      itemDiscountRate = lineGross > 0 ? round2((itemDiscount / lineGross) * 10000) / 10000 : 0;
    } else if (item.discountRate !== undefined && item.discountRate !== null && toFinite(item.discountRate, 0) > 0) {
      itemDiscountRate = clamp(toFinite(item.discountRate, 0), 0, 1);
      itemDiscount = round2(lineGross * itemDiscountRate);
    }
    if (itemDiscount > 0) hasItemDiscounts = true;

    const lineTotal = round2(Math.max(0, lineGross - itemDiscount));
    return {
      index: idx + 1,
      name: String(item.name || `Item ${idx + 1}`),
      description: String(item.description || ''),
      quantity: qty,
      unitPrice,
      lineGross,
      discount: itemDiscount,
      discountRate: itemDiscountRate,
      lineTotal,
    };
  });

  const itemsGross = round2(normalizedItems.reduce((acc, it) => acc + it.lineGross, 0));
  const itemDiscountTotal = round2(normalizedItems.reduce((acc, it) => acc + it.discount, 0));
  const subtotal = round2(normalizedItems.reduce((acc, it) => acc + it.lineTotal, 0));

  let orderDiscount = 0;
  let orderDiscountRate = 0;
  if (invoiceData.discount !== undefined && invoiceData.discount !== null && toFinite(invoiceData.discount, 0) > 0) {
    orderDiscount = round2(clamp(toFinite(invoiceData.discount, 0), 0, subtotal));
  } else if (invoiceData.discountRate !== undefined && invoiceData.discountRate !== null && toFinite(invoiceData.discountRate, 0) > 0) {
    orderDiscountRate = clamp(toFinite(invoiceData.discountRate, 0), 0, 1);
    orderDiscount = round2(subtotal * orderDiscountRate);
  }

  const taxable = round2(Math.max(0, subtotal - orderDiscount));
  const taxRate = Math.max(0, toFinite(invoiceData.taxRate || 0, 0)); // 例如 0.06 代表 6%
  const taxAmount = round2(taxable * taxRate);
  const total = round2(taxable + taxAmount);

  return {
    items: normalizedItems,
    itemsGross,
    itemDiscountTotal,
    hasItemDiscounts,
    subtotal,
    discount: orderDiscount,
    orderDiscountRate,
    taxableSubtotal: taxable,
    taxRate,
    taxAmount,
    total,
    currency: String(invoiceData.currency || 'USD').toUpperCase(),
  };
}

function getInvoiceLabels(locale = 'bilingual') {
  const mode = ['en', 'zh', 'bilingual'].includes(locale) ? locale : 'bilingual';
  if (mode === 'en') {
    return {
      defaultDocType: 'COMMERCIAL QUOTATION',
      taxId: 'Tax ID',
      invNo: 'Quote / Inv No.',
      issueDate: 'Issue Date',
      dueDate: 'Valid / Due Date',
      currency: 'Currency',
      billTo: 'BILL TO',
      colItem: 'Item & Description',
      colQty: 'Qty',
      colUnit: 'Unit Price',
      colDisc: 'Discount',
      colAmount: 'Amount',
      grossSubtotal: 'Items Gross Subtotal',
      itemDiscounts: 'Line-Item Discounts',
      subtotal: 'Subtotal',
      orderDiscount: 'Order Discount',
      taxableSubtotal: 'Taxable Subtotal',
      tax: 'Tax',
      total: 'Total',
      payInstr: 'Payment Instructions:',
      notes: 'Terms & Notes:',
      emptyItems: 'No line items provided.',
    };
  }
  if (mode === 'zh') {
    return {
      defaultDocType: '商业报价单',
      taxId: '税号',
      invNo: '单据编号',
      issueDate: '开具日期',
      dueDate: '有效期 / 到期日',
      currency: '币种',
      billTo: '客户信息',
      colItem: '项目及规格说明',
      colQty: '数量',
      colUnit: '单价',
      colDisc: '分项折扣',
      colAmount: '小计金额',
      grossSubtotal: '商品原价总额',
      itemDiscounts: '分项折扣合计',
      subtotal: '折后小计',
      orderDiscount: '整单折扣',
      taxableSubtotal: '计税金额',
      tax: '税费',
      total: '总计金额',
      payInstr: '付款说明：',
      notes: '备注与条款：',
      emptyItems: '暂未提供商品明细。',
    };
  }
  return {
    defaultDocType: 'INVOICE / 商业报价单',
    taxId: 'Tax ID / 税号',
    invNo: 'No. / 编号',
    issueDate: 'Issue Date / 日期',
    dueDate: 'Due Date / 到期日',
    currency: 'Currency / 币种',
    billTo: 'BILL TO / 客户信息',
    colItem: 'Item / 项目明细',
    colQty: 'Qty',
    colUnit: 'Unit Price',
    colDisc: 'Discount / 折扣',
    colAmount: 'Amount',
    grossSubtotal: 'Items Gross / 原价总额',
    itemDiscounts: 'Line Discounts / 分项折扣',
    subtotal: 'Subtotal / 小计',
    orderDiscount: 'Order Discount / 整单折扣',
    taxableSubtotal: 'Taxable / 计税小计',
    tax: 'Tax',
    total: 'Total / 合计',
    payInstr: 'Payment Instructions / 付款说明：',
    notes: 'Notes / 备注：',
    emptyItems: 'No line items provided.',
  };
}

function escapeMultilineHtml(str) {
  return escapeHtml(str).replace(/\r\n|\r|\n/g, '<br />');
}

function buildInvoiceBody(invoiceData = {}, accentColor = '#1d4ed8') {
  const calc = calculateInvoiceTotals(invoiceData);
  const L = getInvoiceLabels(invoiceData.locale);
  const seller = invoiceData.seller || {};
  const buyer = invoiceData.buyer || {};
  const docTitle = invoiceData.documentType || L.defaultDocType;
  const colSpan = calc.hasItemDiscounts ? 6 : 5;

  const rowsHtml = calc.items
    .map((it) => {
      const discCell = calc.hasItemDiscounts
        ? `<td class="num disc-cell">${
            it.discount > 0
              ? `-${formatMoney(it.discount, calc.currency)}${
                  it.discountRate > 0 ? `<div class="disc-rate">(${(it.discountRate * 100).toFixed(1)}%)</div>` : ''
                }`
              : '<span class="muted">—</span>'
          }</td>`
        : '';
      return `
      <tr>
        <td class="num">${it.index}</td>
        <td class="item-col">
          <div class="item-name">${escapeHtml(it.name)}</div>
          ${it.description ? `<div class="item-desc">${escapeMultilineHtml(it.description)}</div>` : ''}
        </td>
        <td class="num">${it.quantity}</td>
        <td class="num">${formatMoney(it.unitPrice, calc.currency)}</td>
        ${discCell}
        <td class="num strong">${formatMoney(it.lineTotal, calc.currency)}</td>
      </tr>`;
    })
    .join('');

  const taxLabel =
    invoiceData.locale === 'zh'
      ? `${L.tax} (${(calc.taxRate * 100).toFixed(2)}%)`
      : invoiceData.locale === 'en'
        ? `${L.tax} (${(calc.taxRate * 100).toFixed(2)}%)`
        : `${L.tax} (${(calc.taxRate * 100).toFixed(2)}%) / 税费`;

  return `
    <div class="inv-header">
      <div class="inv-brand-col">
        <div class="inv-badge" style="color:${accentColor};">${escapeHtml(docTitle)}</div>
        <h1 class="inv-brand">${escapeHtml(seller.name || 'Service Provider')}</h1>
        ${seller.address ? `<div class="muted">${escapeHtml(seller.address)}</div>` : ''}
        ${seller.email ? `<div class="muted">${escapeHtml(seller.email)}</div>` : ''}
        ${seller.taxId ? `<div class="muted">${escapeHtml(L.taxId)}: ${escapeHtml(seller.taxId)}</div>` : ''}
      </div>
      <div class="inv-meta">
        <div><span>${escapeHtml(L.invNo)}:</span> <strong>${escapeHtml(invoiceData.invoiceNumber || 'INV-0001')}</strong></div>
        <div><span>${escapeHtml(L.issueDate)}:</span> ${escapeHtml(invoiceData.issueDate || new Date().toISOString().slice(0, 10))}</div>
        ${invoiceData.dueDate ? `<div><span>${escapeHtml(L.dueDate)}:</span> ${escapeHtml(invoiceData.dueDate)}</div>` : ''}
        <div><span>${escapeHtml(L.currency)}:</span> ${escapeHtml(calc.currency)}</div>
      </div>
    </div>

    <div class="inv-bill-to">
      <div class="section-label">${escapeHtml(L.billTo)}</div>
      <div class="buyer-name">${escapeHtml(buyer.name || 'Client')}</div>
      ${buyer.company ? `<div class="muted">${escapeHtml(buyer.company)}</div>` : ''}
      ${buyer.address ? `<div class="muted">${escapeHtml(buyer.address)}</div>` : ''}
      ${buyer.email ? `<div class="muted">${escapeHtml(buyer.email)}</div>` : ''}
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th class="num" style="width:36px;">#</th>
          <th>${escapeHtml(L.colItem)}</th>
          <th class="num" style="width:58px;">${escapeHtml(L.colQty)}</th>
          <th class="num" style="width:96px;">${escapeHtml(L.colUnit)}</th>
          ${calc.hasItemDiscounts ? `<th class="num" style="width:96px;">${escapeHtml(L.colDisc)}</th>` : ''}
          <th class="num" style="width:108px;">${escapeHtml(L.colAmount)}</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || `<tr><td colspan="${colSpan}" class="muted">${escapeHtml(L.emptyItems)}</td></tr>`}
      </tbody>
    </table>

    <div class="inv-bottom-wrap">
      <div class="inv-summary">
        ${calc.hasItemDiscounts ? `<div class="sum-row"><span>${escapeHtml(L.grossSubtotal)}</span><span>${formatMoney(calc.itemsGross, calc.currency)}</span></div>` : ''}
        ${calc.itemDiscountTotal > 0 ? `<div class="sum-row"><span>${escapeHtml(L.itemDiscounts)}</span><span class="disc-val">-${formatMoney(calc.itemDiscountTotal, calc.currency)}</span></div>` : ''}
        <div class="sum-row"><span>${escapeHtml(L.subtotal)}</span><span>${formatMoney(calc.subtotal, calc.currency)}</span></div>
        ${calc.discount > 0 ? `<div class="sum-row"><span>${escapeHtml(L.orderDiscount)}${calc.orderDiscountRate > 0 ? ` (${(calc.orderDiscountRate * 100).toFixed(1)}%)` : ''}</span><span class="disc-val">-${formatMoney(calc.discount, calc.currency)}</span></div>` : ''}
        ${calc.discount > 0 && calc.taxRate > 0 ? `<div class="sum-row"><span>${escapeHtml(L.taxableSubtotal)}</span><span>${formatMoney(calc.taxableSubtotal, calc.currency)}</span></div>` : ''}
        ${calc.taxRate > 0 ? `<div class="sum-row"><span>${escapeHtml(taxLabel)}</span><span>${formatMoney(calc.taxAmount, calc.currency)}</span></div>` : ''}
        <div class="sum-row total" style="border-top:2px solid ${accentColor};color:${accentColor};">
          <span>${escapeHtml(L.total)}</span>
          <span>${formatMoney(calc.total, calc.currency)}</span>
        </div>
      </div>

      ${invoiceData.paymentInstructions ? `<div class="inv-notes"><strong>${escapeHtml(L.payInstr)}</strong><p>${escapeMultilineHtml(invoiceData.paymentInstructions)}</p></div>` : ''}
      ${invoiceData.notes ? `<div class="inv-notes"><strong>${escapeHtml(L.notes)}</strong><p>${escapeMultilineHtml(invoiceData.notes)}</p></div>` : ''}
    </div>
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
    font-size: ${template === 'resume' ? '10.2pt' : template === 'invoice' ? '9.8pt' : '10.8pt'};
    line-height: ${template === 'invoice' ? '1.46' : '1.68'};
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
    margin: 12px 0 16px 0;
    font-size: 9.2pt;
    page-break-inside: auto;
  }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 600;
    text-align: left;
    padding: 7px 9px;
    border-bottom: 2px solid #cbd5e1;
  }
  td {
    padding: 6.5px 9px;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  tbody tr:nth-child(even) { background: #fafafa; }

  /* Invoice specific */
  .inv-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 24px;
    border-bottom: 2px solid #e2e8f0;
    padding-bottom: 14px;
    margin-bottom: 16px;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .inv-brand-col { flex: 1; min-width: 0; }
  .inv-badge { font-size: 8.8pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
  .inv-brand { margin: 4px 0 6px 0; font-size: 17pt; line-height: 1.28; color: #0f172a; }
  .inv-meta {
    flex-shrink: 0;
    white-space: nowrap;
    text-align: right;
    font-size: 9pt;
    line-height: 1.75;
    color: #334155;
  }
  .inv-meta span { color: #64748b; }
  .inv-bill-to {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 10px 14px;
    margin-bottom: 14px;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .section-label { font-size: 7.8pt; font-weight: 700; letter-spacing: 0.08em; color: #64748b; margin-bottom: 3px; }
  .buyer-name { font-size: 11.2pt; font-weight: 700; color: #0f172a; }
  .muted { color: #64748b; font-size: 8.8pt; }
  .inv-table .num { text-align: right; white-space: nowrap; }
  .inv-table .item-col { min-width: 180px; }
  .item-name { font-weight: 600; color: #0f172a; line-height: 1.35; }
  .item-desc { font-size: 8.3pt; color: #64748b; margin-top: 2px; line-height: 1.38; }
  .disc-cell { color: #b91c1c; }
  .disc-rate { font-size: 7.6pt; color: #dc2626; }
  .disc-val { color: #b91c1c; }
  .strong { font-weight: 600; }
  .inv-bottom-wrap {
    break-inside: avoid;
    page-break-inside: avoid;
    margin-top: 10px;
  }
  .inv-summary {
    width: 310px;
    margin-left: auto;
    margin-top: 8px;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .sum-row {
    display: flex;
    justify-content: space-between;
    padding: 5px 0;
    font-size: 9.5pt;
    color: #334155;
  }
  .sum-row.total {
    margin-top: 6px;
    padding-top: 8px;
    font-size: 12pt;
    font-weight: 700;
  }
  .inv-notes {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px dashed #cbd5e1;
    font-size: 8.8pt;
    color: #475569;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .inv-notes p { margin: 4px 0 0 0; line-height: 1.48; }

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

import { escapeHtml, markdownToHtml, sanitizeRawHtml } from './markdown.mjs';

const FONT_STACK = `'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Inter', 'Segoe UI', Arial, sans-serif`;
const SERIF_STACK = `'Noto Serif CJK SC', 'Songti SC', 'SimSun', Georgia, 'Times New Roman', serif`;
const MONO_STACK = `'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace`;

function safeColor(color, fallback = '#1d4ed8') {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(color || '')) ? color : fallback;
}

function formatMoney(amount, currency = 'USD', { minDecimals = 2, maxDecimals = 2 } = {}) {
  const num = Number(amount || 0);
  const symbolMap = { USD: '$', CNY: '¥', RMB: '¥', EUR: '€', GBP: '£', HKD: 'HK$', JPY: '¥' };
  const sym = symbolMap[String(currency || 'USD').toUpperCase()] || `${currency} `;
  return `${sym}${num.toLocaleString('en-US', {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
  })}`;
}

function formatUnitPrice(amount, currency = 'USD') {
  const { scale } = parseDecimalToScaled(amount);
  const effectiveScale = Math.min(8, Math.max(2, scale));
  return formatMoney(amount, currency, {
    minDecimals: effectiveScale,
    maxDecimals: effectiveScale,
  });
}

/**
 * 将比例（如 0.0255 -> "2.55%", 0.08875 -> "8.875%", 0.1 -> "10%"）无损格式化为十进制百分比，
 * 去除小数末尾无效 0 但保留全部真实有效小数位，确保纸面费率可复算一致。
 */
function formatPercent(rate) {
  const { int, scale } = parseDecimalToScaled(rate);
  if (int === 0n) return '0%';
  const neg = int < 0n;
  const abs = neg ? -int : int;
  let pctInt = abs;
  let pctScale = scale - 2;
  if (pctScale < 0) {
    pctInt = abs * 10n ** BigInt(-pctScale);
    pctScale = 0;
  }
  const s = pctInt.toString().padStart(pctScale + 1, '0');
  let numStr =
    pctScale === 0 ? s : `${s.slice(0, -pctScale)}.${s.slice(-pctScale).replace(/0+$/, '')}`;
  if (numStr.endsWith('.')) numStr = numStr.slice(0, -1);
  return `${neg ? '-' : ''}${numStr}%`;
}

/**
 * 将数字或数字字符串无损拆解为十进制缩放整数 { int: BigInt, scale: number }（已去除小数末尾无效 0）
 */
function parseDecimalToScaled(value) {
  if (typeof value === 'bigint') return { int: value, scale: 0 };
  let str = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '0') : String(value ?? '0').trim();
  if (!str || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(str)) {
    const fallback = Number(value);
    if (!Number.isFinite(fallback)) return { int: 0n, scale: 0 };
    str = String(fallback);
  }
  const neg = str.startsWith('-');
  if (str.startsWith('-') || str.startsWith('+')) str = str.slice(1);
  const [mantissa, expPart] = str.toLowerCase().split('e');
  const exp = expPart ? parseInt(expPart, 10) : 0;
  const parts = mantissa.split('.');
  const intPart = parts[0] || '0';
  const fracPart = parts[1] || '';
  let digits = `${intPart}${fracPart}`.replace(/^0+/, '') || '0';
  let scale = fracPart.length - exp;
  if (scale < 0) {
    digits = digits === '0' ? '0' : `${digits}${'0'.repeat(-scale)}`;
    scale = 0;
  }
  // 去除小数部分末尾多余的 0，得到最小有效精度位数
  while (scale > 0 && digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    scale -= 1;
  }
  if (digits === '0') return { int: 0n, scale: 0 };
  const intVal = BigInt(digits);
  return { int: neg ? -intVal : intVal, scale };
}

function scaledToCents(scaled, targetScale = 2) {
  let { int, scale } = scaled;
  if (scale <= targetScale) {
    return int * 10n ** BigInt(targetScale - scale);
  }
  const diff = scale - targetScale;
  const divisor = 10n ** BigInt(diff);
  const neg = int < 0n;
  const abs = neg ? -int : int;
  const quot = abs / divisor;
  const rem = abs % divisor;
  const half = divisor / 2n; // 10^diff / 2 = 5 * 10^(diff - 1)
  const rounded = rem >= half ? quot + 1n : quot; // 严格十进制 HALF_UP
  return neg ? -rounded : rounded;
}

function centsToNumber(cents, scale = 2) {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const s = abs.toString().padStart(scale + 1, '0');
  const head = s.slice(0, -scale) || '0';
  const tail = s.slice(-scale);
  return Number(`${neg ? '-' : ''}${head}.${tail}`);
}

function roundDecimalHalfUp(value, targetScale = 2) {
  return scaledToCents(parseDecimalToScaled(value), targetScale);
}

function multiplyDecimalHalfUp(aVal, bVal, targetScale = 2) {
  const a = parseDecimalToScaled(aVal);
  const b = parseDecimalToScaled(bVal);
  return scaledToCents({ int: a.int * b.int, scale: a.scale + b.scale }, targetScale);
}

function clampBigInt(val, min, max) {
  if (val < min) return min;
  if (val > max) return max;
  return val;
}

function toFinite(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * 精确计算报价单/发票金额（严格十进制 BigInt + HALF_UP 舍入规则）：
 * - 舍入时点与规则：
 *   1. 每行原价 lineGross = roundHalfUp(qty * unitPrice, 2)
 *   2. 单行分项折扣 itemDiscount = clamp(roundHalfUp(item.discount, 2), 0, lineGross) 或 roundHalfUp(lineGross * discountRate, 2)
 *   3. 每行折后金额 lineTotal = lineGross - itemDiscount
 *   4. 小计 subtotal = sum(lineTotal)（精确分累加）
 *   5. 整单折扣 orderDiscount = clamp(roundHalfUp(discount, 2), 0, subtotal) 或 roundHalfUp(subtotal * discountRate, 2)
 *   6. 计税小计 taxable = subtotal - orderDiscount
 *   7. 税额 taxAmount = roundHalfUp(taxable * taxRate, 2)（例如 $40.15 * 10% = $4.015 -> HALF_UP = $4.02）
 *   8. 总计 total = taxable + taxAmount
 */
export function calculateInvoiceTotals(invoiceData = {}) {
  const items = Array.isArray(invoiceData.items) ? invoiceData.items : [];
  let hasItemDiscounts = false;

  const normalizedItems = items.map((item, idx) => {
    const rawQty = item.quantity ?? 1;
    const qtyNum = Math.max(0, toFinite(rawQty, 1));
    const qtyInput = qtyNum === 0 ? '0' : (typeof rawQty === 'string' && rawQty.trim() ? rawQty.trim() : qtyNum);

    const rawPrice = item.unitPrice ?? 0;
    const priceNum = Math.max(0, toFinite(rawPrice, 0));
    const priceInput = priceNum === 0 ? '0' : (typeof rawPrice === 'string' && rawPrice.trim() ? rawPrice.trim() : priceNum);

    const lineGrossCents = multiplyDecimalHalfUp(qtyInput, priceInput, 2);

    let itemDiscountCents = 0n;
    let itemDiscountRate = 0;
    if (item.discount !== undefined && item.discount !== null && toFinite(item.discount, 0) > 0) {
      itemDiscountCents = clampBigInt(roundDecimalHalfUp(item.discount, 2), 0n, lineGrossCents);
      itemDiscountRate =
        lineGrossCents > 0n
          ? Math.round((Number(itemDiscountCents) / Number(lineGrossCents)) * 10000) / 10000
          : 0;
    } else if (item.discountRate !== undefined && item.discountRate !== null && toFinite(item.discountRate, 0) > 0) {
      const rateClamped = Math.min(1, Math.max(0, toFinite(item.discountRate, 0)));
      itemDiscountRate = rateClamped;
      const rateInput =
        typeof item.discountRate === 'string' && rateClamped === toFinite(item.discountRate, 0)
          ? item.discountRate.trim()
          : rateClamped;
      itemDiscountCents = clampBigInt(
        multiplyDecimalHalfUp(centsToNumber(lineGrossCents, 2).toFixed(2), rateInput, 2),
        0n,
        lineGrossCents
      );
    }
    if (itemDiscountCents > 0n) hasItemDiscounts = true;

    const lineTotalCents = lineGrossCents - itemDiscountCents;
    return {
      index: idx + 1,
      name: String(item.name || `Item ${idx + 1}`),
      description: String(item.description || ''),
      quantity: qtyNum,
      unitPrice: priceNum,
      lineGrossCents,
      discountCents: itemDiscountCents,
      lineTotalCents,
      lineGross: centsToNumber(lineGrossCents, 2),
      discount: centsToNumber(itemDiscountCents, 2),
      discountRate: itemDiscountRate,
      lineTotal: centsToNumber(lineTotalCents, 2),
    };
  });

  const itemsGrossCents = normalizedItems.reduce((acc, it) => acc + it.lineGrossCents, 0n);
  const itemDiscountTotalCents = normalizedItems.reduce((acc, it) => acc + it.discountCents, 0n);
  const subtotalCents = normalizedItems.reduce((acc, it) => acc + it.lineTotalCents, 0n);

  let orderDiscountCents = 0n;
  let orderDiscountRate = 0;
  if (invoiceData.discount !== undefined && invoiceData.discount !== null && toFinite(invoiceData.discount, 0) > 0) {
    orderDiscountCents = clampBigInt(roundDecimalHalfUp(invoiceData.discount, 2), 0n, subtotalCents);
  } else if (invoiceData.discountRate !== undefined && invoiceData.discountRate !== null && toFinite(invoiceData.discountRate, 0) > 0) {
    const rateClamped = Math.min(1, Math.max(0, toFinite(invoiceData.discountRate, 0)));
    orderDiscountRate = rateClamped;
    const rateInput =
      typeof invoiceData.discountRate === 'string' && rateClamped === toFinite(invoiceData.discountRate, 0)
        ? invoiceData.discountRate.trim()
        : rateClamped;
    orderDiscountCents = clampBigInt(
      multiplyDecimalHalfUp(centsToNumber(subtotalCents, 2).toFixed(2), rateInput, 2),
      0n,
      subtotalCents
    );
  }

  const taxableCents = subtotalCents - orderDiscountCents;
  const rawTaxRate = invoiceData.taxRate ?? 0;
  const taxRate = Math.max(0, toFinite(rawTaxRate, 0)); // 例如 0.06 代表 6%
  const taxRateInput =
    taxRate === 0 ? '0' : typeof rawTaxRate === 'string' && rawTaxRate.trim() ? rawTaxRate.trim() : taxRate;
  const taxAmountCents = multiplyDecimalHalfUp(centsToNumber(taxableCents, 2).toFixed(2), taxRateInput, 2);
  const totalCents = taxableCents + taxAmountCents;

  return {
    items: normalizedItems.map(({ lineGrossCents, discountCents, lineTotalCents, ...rest }) => rest),
    itemsGross: centsToNumber(itemsGrossCents, 2),
    itemDiscountTotal: centsToNumber(itemDiscountTotalCents, 2),
    hasItemDiscounts,
    subtotal: centsToNumber(subtotalCents, 2),
    discount: centsToNumber(orderDiscountCents, 2),
    orderDiscountRate,
    taxableSubtotal: centsToNumber(taxableCents, 2),
    taxRate,
    taxAmount: centsToNumber(taxAmountCents, 2),
    total: centsToNumber(totalCents, 2),
    roundingRule: 'HALF_UP',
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
                  it.discountRate > 0 ? `<div class="disc-rate">(${formatPercent(it.discountRate)})</div>` : ''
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
        <td class="num">${formatUnitPrice(it.unitPrice, calc.currency)}</td>
        ${discCell}
        <td class="num strong">${formatMoney(it.lineTotal, calc.currency)}</td>
      </tr>`;
    })
    .join('');

  const taxLabel =
    invoiceData.locale === 'zh'
      ? `${L.tax} (${formatPercent(calc.taxRate)})`
      : invoiceData.locale === 'en'
        ? `${L.tax} (${formatPercent(calc.taxRate)})`
        : `${L.tax} (${formatPercent(calc.taxRate)}) / 税费`;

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
        ${calc.discount > 0 ? `<div class="sum-row"><span>${escapeHtml(L.orderDiscount)}${calc.orderDiscountRate > 0 ? ` (${formatPercent(calc.orderDiscountRate)})` : ''}</span><span class="disc-val">-${formatMoney(calc.discount, calc.currency)}</span></div>` : ''}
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

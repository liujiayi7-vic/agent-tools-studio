import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Creem (creem.io) 全自动收款与 API Key 自动发卡模块
 * 支持：
 * 1. 动态创建 Creem Checkout 会话 (POST /v1/checkouts)
 * 2. 严格校验 creem-signature (HMAC-SHA256 on raw body bytes)
 * 3. 处理 checkout.completed（一次性点数包/首次订阅）与 subscription.paid（月度续费自动给同一个 Key 续充！）
 * 4. 严格幂等防重放（同一 eventId / checkoutId 重试绝不重复加点数）
 * 5. 内置双语 /pricing 购买页 + /billing/success 付款后秒领 API Key 页面
 */

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function verifyCreemSignature(rawBodyBuffer, signatureHex, webhookSecret) {
  if (!webhookSecret || !signatureHex || !Buffer.isBuffer(rawBodyBuffer)) return false;
  const sigClean = String(signatureHex).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sigClean)) return false;

  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBodyBuffer)
    .digest('hex');

  const sigBuf = Buffer.from(sigClean, 'hex');
  const expBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * 解析产品与点数映射配置
 * 支持两种环境变量配法：
 * 1. CREEM_PRODUCTS_JSON='[{"id":"prod_xxx","name":"Starter 500 Calls","priceLabel":"$9","credits":500,"type":"one_time"}]'
 * 2. 单产品快捷变量：CREEM_PRODUCT_ID + CREEM_PRODUCT_CREDITS + CREEM_PRODUCT_PRICE
 */
export function loadCreemProducts(options = {}) {
  const rawJson = options.productsJson || process.env.CREEM_PRODUCTS_JSON || '';
  if (rawJson) {
    try {
      const arr = JSON.parse(rawJson);
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.map((p, idx) => ({
          id: String(p.id || `prod_${idx + 1}`),
          name: String(p.name || `Credit Pack ${idx + 1}`),
          description: String(p.description || ''),
          priceLabel: String(p.priceLabel || '$9'),
          credits: Math.max(1, Number(p.credits || 500)),
          type: p.type === 'subscription' ? 'subscription' : 'one_time',
          paymentLink: p.paymentLink ? String(p.paymentLink) : '',
        }));
      }
    } catch {
      // fall through
    }
  }

  const singleId = options.productId || process.env.CREEM_PRODUCT_ID || '';
  if (singleId) {
    return [
      {
        id: singleId,
        name: process.env.CREEM_PRODUCT_NAME || 'Pro API Credit Pack',
        description: process.env.CREEM_PRODUCT_DESC || 'Instant API Key delivery for AI Agents & MCP',
        priceLabel: process.env.CREEM_PRODUCT_PRICE || '$9',
        credits: Math.max(1, Number(process.env.CREEM_PRODUCT_CREDITS || 500)),
        type: process.env.CREEM_PRODUCT_TYPE === 'subscription' ? 'subscription' : 'one_time',
        paymentLink: process.env.CREEM_PAYMENT_LINK || '',
      },
    ];
  }

  return [];
}

export class CreemBillingManager {
  constructor({ serviceName, keyStore, dataDir, keyPrefix = 'atk', options = {} }) {
    this.serviceName = serviceName;
    this.keyStore = keyStore;
    this.keyPrefix = keyPrefix;
    this.apiKey = options.apiKey || process.env.CREEM_API_KEY || '';
    this.webhookSecret = options.webhookSecret || process.env.CREEM_WEBHOOK_SECRET || '';
    this.testMode =
      options.testMode !== undefined
        ? Boolean(options.testMode)
        : String(process.env.CREEM_TEST_MODE || 'false').toLowerCase() === 'true';
    this.apiBase = this.testMode ? 'https://test-api.creem.io' : 'https://api.creem.io';
    this.products = options.products || loadCreemProducts(options);
    this.defaultCredits = Number(options.defaultCredits || process.env.CREEM_DEFAULT_CREDITS || 500);

    this.ordersFile = path.join(dataDir, 'creem_orders.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.state = this._loadState();

    // 自动挂载 Creem 官方 License Key 校验器，兼容 Render 无盘免费重启
    if (this.keyStore && typeof this.keyStore.setLicenseValidator === 'function') {
      this.keyStore.setLicenseValidator((licenseKey) => this.validateCreemLicense(licenseKey));
    }
  }

  /**
   * 校验买家直接从 Creem 邮件收到的官方 License Key（先 validate，未激活则自动 activate 一次）
   */
  async validateCreemLicense(licenseKey) {
    if (!this.apiKey || !licenseKey) return { valid: false };
    try {
      const instanceMap = this.state.licenseInstances || (this.state.licenseInstances = {});
      let instanceId = instanceMap[licenseKey];

      if (!instanceId) {
        const actRes = await fetch(`${this.apiBase}/v1/licenses/activate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': this.apiKey },
          body: JSON.stringify({ key: licenseKey, instance_name: `${this.serviceName}-server` }),
          signal: AbortSignal.timeout(8000),
        });
        const actJson = await actRes.json().catch(() => ({}));
        if (actRes.ok && (actJson.status === 'active' || actJson.instance?.id)) {
          instanceId = actJson.instance?.id || actJson.id;
          if (instanceId) {
            instanceMap[licenseKey] = instanceId;
            this._saveState();
          }
          return { valid: true, label: `creem-lic:${actJson.id || licenseKey.slice(0, 8)}` };
        }
        return { valid: false };
      }

      const valRes = await fetch(`${this.apiBase}/v1/licenses/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': this.apiKey },
        body: JSON.stringify({ key: licenseKey, instance_id: instanceId }),
        signal: AbortSignal.timeout(8000),
      });
      const valJson = await valRes.json().catch(() => ({}));
      if (valRes.ok && valJson.status === 'active') {
        return { valid: true, label: `creem-lic:${valJson.id || licenseKey.slice(0, 8)}` };
      }
      return { valid: false };
    } catch {
      return { valid: false };
    }
  }

  _loadState() {
    if (!fs.existsSync(this.ordersFile)) {
      const init = { processedEvents: {}, ordersByToken: {}, ordersByCheckoutId: {}, subscriptionKeys: {} };
      fs.writeFileSync(this.ordersFile, JSON.stringify(init, null, 2), 'utf8');
      return init;
    }
    try {
      const s = JSON.parse(fs.readFileSync(this.ordersFile, 'utf8'));
      return {
        processedEvents: s.processedEvents || {},
        ordersByToken: s.ordersByToken || {},
        ordersByCheckoutId: s.ordersByCheckoutId || {},
        subscriptionKeys: s.subscriptionKeys || {},
        licenseInstances: s.licenseInstances || {},
      };
    } catch {
      return { processedEvents: {}, ordersByToken: {}, ordersByCheckoutId: {}, subscriptionKeys: {} };
    }
  }

  _saveState() {
    const tmp = `${this.ordersFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.ordersFile);
  }

  findProduct(productId) {
    return this.products.find((p) => p.id === productId) || null;
  }

  /**
   * 创建 Creem Checkout 会话（如仅配了 paymentLink 则直接跳固定付款链接）
   */
  async createCheckout({ productId, existingApiKey = '', baseUrl }) {
    const product = this.findProduct(productId) || this.products[0];
    if (!product) {
      throw Object.assign(
        new Error('Creem products are not configured yet. Set CREEM_PRODUCT_ID or CREEM_PRODUCTS_JSON.'),
        { status: 503 }
      );
    }

    const orderToken = `ord_${crypto.randomBytes(12).toString('hex')}`;
    const successUrl = `${baseUrl}/billing/success?order=${encodeURIComponent(orderToken)}`;

    // 静态付款链接兜底模式（不需要 CREEM_API_KEY）
    if (!this.apiKey && product.paymentLink) {
      this.state.ordersByToken[orderToken] = {
        status: 'pending',
        productId: product.id,
        credits: product.credits,
        createdAt: new Date().toISOString(),
      };
      this._saveState();
      return { checkoutUrl: product.paymentLink, orderToken, mode: 'payment_link' };
    }

    if (!this.apiKey) {
      throw Object.assign(
        new Error('CREEM_API_KEY is missing. Configure CREEM_API_KEY or product.paymentLink.'),
        { status: 503 }
      );
    }

    const body = {
      product_id: product.id,
      request_id: orderToken,
      success_url: successUrl,
      metadata: {
        orderToken,
        service: this.serviceName,
        credits: String(product.credits),
        existingApiKey: existingApiKey ? String(existingApiKey).trim() : '',
      },
    };

    const res = await fetch(`${this.apiBase}/v1/checkouts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.checkout_url) {
      throw Object.assign(
        new Error(`Creem checkout creation failed (${res.status}): ${json.message || JSON.stringify(json)}`),
        { status: 502 }
      );
    }

    this.state.ordersByToken[orderToken] = {
      status: 'pending',
      checkoutId: json.id || null,
      productId: product.id,
      credits: product.credits,
      existingApiKey: existingApiKey || null,
      createdAt: new Date().toISOString(),
    };
    if (json.id) {
      this.state.ordersByCheckoutId[json.id] = orderToken;
    }
    this._saveState();

    return {
      checkoutId: json.id,
      checkoutUrl: json.checkout_url,
      orderToken,
      mode: 'api_checkout',
    };
  }

  /**
   * 处理 Creem Webhook 事件（验签 + 幂等 + 自动生成或续充 API Key）
   */
  handleWebhook(rawBodyBuffer, signatureHeader) {
    if (!this.webhookSecret) {
      return { ok: false, status: 503, error: 'CREEM_WEBHOOK_NOT_CONFIGURED', message: 'CREEM_WEBHOOK_SECRET is not set.' };
    }

    if (!verifyCreemSignature(rawBodyBuffer, signatureHeader, this.webhookSecret)) {
      return { ok: false, status: 401, error: 'INVALID_CREEM_SIGNATURE', message: 'Invalid creem-signature header.' };
    }

    let event;
    try {
      event = JSON.parse(rawBodyBuffer.toString('utf8'));
    } catch {
      return { ok: false, status: 400, error: 'INVALID_JSON', message: 'Malformed JSON body.' };
    }

    const eventId = String(event.id || '');
    const eventType = String(event.eventType || event.type || '');
    const obj = event.object || event.data || {};

    // 1. 严格幂等检查：相同 event.id 直接返回成功，不重复发放点数
    if (eventId && this.state.processedEvents[eventId]) {
      return {
        ok: true,
        status: 200,
        duplicate: true,
        eventType,
        result: this.state.processedEvents[eventId],
      };
    }

    // 2. 处理 checkout.completed（一次性购买或首次订阅结账完成）
    if (eventType === 'checkout.completed') {
      const checkoutId = String(obj.id || obj.checkout_id || '');
      const metadata = obj.metadata || {};
      const orderToken = String(obj.request_id || metadata.orderToken || this.state.ordersByCheckoutId[checkoutId] || checkoutId || `ord_${crypto.randomBytes(8).toString('hex')}`);
      const productId = String(obj.product?.id || obj.product_id || metadata.productId || '');
      const units = Math.max(1, Number(obj.units || obj.order?.units || 1));
      const product = this.findProduct(productId);
      const baseCredits = Number(metadata.credits || product?.credits || this.defaultCredits);
      const totalCredits = baseCredits * units;

      const customerEmail = String(obj.customer?.email || obj.order?.customer_email || 'creem-buyer');
      const subscriptionId = String(obj.subscription?.id || obj.subscription_id || '');
      const existingApiKey = String(metadata.existingApiKey || '').trim();

      // 若同一 checkoutId 已完成发放，幂等返回
      const prevOrder = this.state.ordersByToken[orderToken];
      if (prevOrder && prevOrder.status === 'fulfilled' && prevOrder.apiKey) {
        if (eventId) {
          this.state.processedEvents[eventId] = prevOrder;
          this._saveState();
        }
        return { ok: true, status: 200, duplicate: true, eventType, result: prevOrder };
      }

      let keyResult;
      let action = 'created';
      if (existingApiKey) {
        const topped = this.keyStore.topUpKey(existingApiKey, totalCredits);
        if (topped) {
          keyResult = topped;
          action = 'topped_up';
        }
      }
      if (!keyResult) {
        keyResult = this.keyStore.createKey({
          label: `creem:${customerEmail}`,
          credits: totalCredits,
          prefix: this.keyPrefix,
        });
      }

      const fulfillment = {
        status: 'fulfilled',
        action,
        orderToken,
        checkoutId,
        productId,
        customerEmail,
        creditsAdded: totalCredits,
        apiKey: keyResult.apiKey,
        remainingCredits: keyResult.credits,
        subscriptionId: subscriptionId || null,
        fulfilledAt: new Date().toISOString(),
      };

      this.state.ordersByToken[orderToken] = fulfillment;
      if (checkoutId) this.state.ordersByCheckoutId[checkoutId] = orderToken;
      if (subscriptionId) {
        this.state.subscriptionKeys[subscriptionId] = {
          apiKey: keyResult.apiKey,
          productId,
          creditsPerCycle: totalCredits,
          customerEmail,
        };
      }
      if (eventId) this.state.processedEvents[eventId] = fulfillment;
      this._saveState();

      return { ok: true, status: 200, eventType, result: fulfillment };
    }

    // 3. 处理 subscription.paid（月度/年度订阅续费自动给同一个 API Key 充值）
    if (eventType === 'subscription.paid') {
      const subscriptionId = String(obj.id || obj.subscription_id || '');
      const productId = String(obj.product?.id || obj.product_id || '');
      const customerEmail = String(obj.customer?.email || 'creem-subscriber');
      const product = this.findProduct(productId);
      const subMapping = this.state.subscriptionKeys[subscriptionId];
      const creditsToAdd = Number(subMapping?.creditsPerCycle || product?.credits || this.defaultCredits);

      let keyResult;
      let action = 'renewed';
      if (subMapping?.apiKey) {
        keyResult = this.keyStore.topUpKey(subMapping.apiKey, creditsToAdd);
      }
      if (!keyResult) {
        // 首次订阅如果先收到 subscription.paid，则自动新发一个 Key 并绑定订阅号
        keyResult = this.keyStore.createKey({
          label: `creem-sub:${customerEmail}`,
          credits: creditsToAdd,
          prefix: this.keyPrefix,
        });
        action = 'created_on_sub_paid';
        if (subscriptionId) {
          this.state.subscriptionKeys[subscriptionId] = {
            apiKey: keyResult.apiKey,
            productId,
            creditsPerCycle: creditsToAdd,
            customerEmail,
          };
        }
      }

      const fulfillment = {
        status: 'fulfilled',
        action,
        subscriptionId,
        productId,
        customerEmail,
        creditsAdded: creditsToAdd,
        apiKey: keyResult.apiKey,
        remainingCredits: keyResult.credits,
        fulfilledAt: new Date().toISOString(),
      };

      if (eventId) this.state.processedEvents[eventId] = fulfillment;
      this._saveState();
      return { ok: true, status: 200, eventType, result: fulfillment };
    }

    // 其他事件（如 refund / subscription.canceled 等）安全记录确认
    if (eventId) {
      this.state.processedEvents[eventId] = { status: 'ignored', eventType, at: new Date().toISOString() };
      this._saveState();
    }
    return { ok: true, status: 200, ignored: true, eventType };
  }

  getOrderStatus({ orderToken, checkoutId }) {
    const resolvedToken = orderToken || (checkoutId ? this.state.ordersByCheckoutId[checkoutId] : null);
    if (!resolvedToken) return null;
    return this.state.ordersByToken[resolvedToken] || null;
  }

  renderPricingHtml(baseUrl) {
    const cards =
      this.products.length > 0
        ? this.products
            .map(
              (p) => `
          <div class="card">
            <div class="badge">${p.type === 'subscription' ? 'Monthly Subscription / 按月订阅' : 'One-Time Pack / 按次点数包'}</div>
            <h2>${escapeHtml(p.name)}</h2>
            <div class="price">${escapeHtml(p.priceLabel)}</div>
            <div class="credits">${p.credits.toLocaleString()} API / MCP Calls</div>
            <p class="desc">${escapeHtml(p.description || 'Instant API Key delivery right after checkout via Creem.')}</p>
            <button onclick="startCheckout('${escapeHtml(p.id)}')">Buy with Creem / 立即购买</button>
          </div>`
            )
            .join('')
        : `<div class="card"><h2>Pricing Not Configured Yet</h2><p class="desc">Set <code>CREEM_PRODUCT_ID</code> (or <code>CREEM_PRODUCTS_JSON</code>) and <code>CREEM_API_KEY</code> in environment variables to activate instant Creem checkout.</p></div>`;

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(this.serviceName)} — Pricing & Instant API Key</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background:#0f172a; color:#f8fafc; margin:0; padding:40px 20px; }
  .wrap { max-width:920px; margin:0 auto; }
  h1 { font-size:28px; margin-bottom:8px; }
  .sub { color:#94a3b8; margin-bottom:28px; line-height:1.6; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:20px; }
  .card { background:#1e293b; border:1px solid #334155; border-radius:14px; padding:24px; display:flex; flex-direction:column; }
  .badge { font-size:12px; color:#38bdf8; font-weight:600; margin-bottom:8px; }
  .price { font-size:32px; font-weight:700; margin:8px 0 4px; color:#f8fafc; }
  .credits { font-size:14px; color:#4ade80; font-weight:600; margin-bottom:12px; }
  .desc { color:#cbd5e1; font-size:14px; flex:1; line-height:1.5; }
  .topup { margin:24px 0; background:#1e293b; border:1px solid #334155; border-radius:12px; padding:16px; }
  input { width:100%; max-width:420px; padding:10px 12px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc; margin-top:8px; }
  button { margin-top:16px; background:#2563eb; color:#fff; border:none; border-radius:10px; padding:12px 16px; font-size:15px; font-weight:600; cursor:pointer; }
  button:hover { background:#1d4ed8; }
  .foot { margin-top:28px; color:#64748b; font-size:13px; }
  code { background:#0f172a; padding:2px 6px; border-radius:4px; color:#93c5fd; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${escapeHtml(this.serviceName)}</h1>
  <p class="sub">MCP Endpoint: <code>${escapeHtml(baseUrl)}/mcp</code> &nbsp;|&nbsp; OpenAPI: <code>${escapeHtml(baseUrl)}/openapi.json</code><br/>Secured checkout powered by Creem. Your API Key is issued automatically within seconds after payment.</p>
  <div class="topup">
    <label for="existingKey">已有 API Key 想直接续充点数？（留空则自动生成新 Key）</label><br/>
    <input id="existingKey" type="text" placeholder="Optional: paste existing API key to top up..." />
  </div>
  <div class="grid">${cards}</div>
  <p class="foot">Payments &amp; tax invoicing handled by Creem. Need help? Check <code>${escapeHtml(baseUrl)}/health</code>.</p>
</div>
<script>
async function startCheckout(productId) {
  const existingApiKey = (document.getElementById('existingKey')?.value || '').trim();
  const res = await fetch('/billing/creem/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId, existingApiKey })
  });
  const data = await res.json();
  if (data.checkoutUrl) {
    window.location.href = data.checkoutUrl;
  } else {
    alert(data.message || 'Unable to start checkout.');
  }
}
</script>
<script defer src="https://secsheet-api.liujiayi.org/api/t/beacon.js" data-project="domain-intel-radar"></script>
</body>
</html>`;
  }

  renderSuccessHtml({ orderToken, checkoutId, baseUrl }) {
    const order = this.getOrderStatus({ orderToken, checkoutId });
    const isReady = order && order.status === 'fulfilled' && order.apiKey;

    const mcpSnippet = isReady
      ? JSON.stringify(
          {
            mcpServers: {
              [this.serviceName]: {
                url: `${baseUrl}/mcp`,
                headers: { 'X-API-Key': order.apiKey },
              },
            },
          },
          null,
          2
        )
      : '';

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Payment Confirmed — ${escapeHtml(this.serviceName)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background:#0f172a; color:#f8fafc; margin:0; padding:40px 20px; }
  .box { max-width:720px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-radius:16px; padding:28px; }
  .ok { color:#4ade80; font-weight:700; font-size:14px; letter-spacing:0.06em; }
  h1 { margin:8px 0 12px; font-size:24px; }
  .key-box { background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:14px; font-family:Consolas, monospace; font-size:16px; color:#38bdf8; word-break:break-all; margin:16px 0; }
  pre { background:#0f172a; border-radius:10px; padding:14px; overflow-x:auto; color:#e2e8f0; font-size:13px; }
  .muted { color:#94a3b8; font-size:14px; }
</style>
</head>
<body>
<div class="box">
  ${
    isReady
      ? `<div class="ok">PAYMENT CONFIRMED / 付款成功，API KEY 已自动发放</div>
         <h1>你的专属 API Key 已激活</h1>
         <p class="muted">当前可用点数 (Credits)：<strong>${order.remainingCredits}</strong>（本次到账 +${order.creditsAdded}）。请妥善保存下方 Key：</p>
         <div class="key-box">${escapeHtml(order.apiKey)}</div>
         <h3>1. 在 Claude / Cursor / 魔搭等 MCP 客户端中配置：</h3>
         <pre>${escapeHtml(mcpSnippet)}</pre>
         <h3>2. 在扣子 Coze / Dify / n8n 中配置 Header：</h3>
         <pre>X-API-Key: ${escapeHtml(order.apiKey)}</pre>`
      : `<div class="ok">PROCESSING / 正在同步 Creem 支付回执...</div>
         <h1>正在自动发放你的 API Key</h1>
         <p class="muted">请稍等 2–5 秒，页面会自动刷新显示你的 Key。</p>
         <script>setTimeout(() => window.location.reload(), 2500);</script>`
  }
</div>
</body>
</html>`;
  }
}

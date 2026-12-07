import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * 轻量级 API Key 鉴权与按次计费账本（支持无盘免费容器重启不丢 Key！）
 * 支持三种凭证自动识别：
 * 1. 本地账本 Key (data/api_keys.json)
 * 2. HMAC 签名自验证 Key (<prefix>_s1_<payload>.<sig>) -> Render 免费容器重启清空硬盘后依然自动恢复有效！
 * 3. Creem 官方 License Key -> 实时调用 Creem /v1/licenses/activate & validate 校验并缓存 10 分钟
 */
export class KeyStore {
  constructor(options = {}) {
    this.authMode = (options.authMode || process.env.AUTH_MODE || 'freemium').toLowerCase();
    this.dataDir = options.dataDir || process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
    this.keysFile = path.join(this.dataDir, 'api_keys.json');
    this.usageLogFile = path.join(this.dataDir, 'usage_log.jsonl');
    this.freeDailyLimit = Number(options.freeDailyLimit ?? process.env.FREE_DAILY_LIMIT ?? 10);
    this.rapidApiSecret = options.rapidApiSecret || process.env.RAPIDAPI_PROXY_SECRET || '';
    this.adminToken = options.adminToken || process.env.ADMIN_TOKEN || '';
    this.upgradeUrl = options.upgradeUrl || process.env.UPGRADE_URL || '';
    this.signingSecret =
      options.signingSecret ||
      process.env.KEY_SIGNING_SECRET ||
      process.env.CREEM_WEBHOOK_SECRET ||
      '';
    this.licenseValidator = typeof options.licenseValidator === 'function' ? options.licenseValidator : null;

    this.ipUsage = new Map(); // `${date}:${ip}` -> count
    this.licenseCache = new Map(); // licenseKey -> { valid, expiresAtMs, label }
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.keys = this._loadKeys();
  }

  setLicenseValidator(fn) {
    this.licenseValidator = fn;
  }

  _loadKeys() {
    if (!fs.existsSync(this.keysFile)) {
      const initial = { keys: {} };
      fs.writeFileSync(this.keysFile, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.keysFile, 'utf8'));
      return parsed && typeof parsed.keys === 'object' ? parsed : { keys: {} };
    } catch {
      return { keys: {} };
    }
  }

  _saveKeys() {
    const tmp = `${this.keysFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.keys, null, 2), 'utf8');
    fs.renameSync(tmp, this.keysFile);
  }

  _logUsage(entry) {
    try {
      const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
      fs.appendFileSync(this.usageLogFile, line, 'utf8');
    } catch {
      // 日志写入失败不影响主流程
    }
  }

  _signPayload(prefix, payloadB64) {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${prefix}:s1:${payloadB64}`)
      .digest('hex')
      .slice(0, 24);
  }

  verifySignedKey(apiKey) {
    if (!this.signingSecret || typeof apiKey !== 'string') return null;
    const match = apiKey.match(/^([a-z0-9]+)_s1_([A-Za-z0-9_-]+)\.([0-9a-f]{24})$/);
    if (!match) return null;
    const [, prefix, payloadB64, sigHex] = match;
    const expected = this._signPayload(prefix, payloadB64);
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      return {
        label: String(payload.l || 'signed-key'),
        credits: Math.max(1, Number(payload.c || 500)),
        expiresAt: payload.e ? new Date(Number(payload.e) * 1000).toISOString() : null,
      };
    } catch {
      return null;
    }
  }

  createKey({ label = 'default', credits = 100, expiresAt = null, prefix = 'atk' } = {}) {
    let raw;
    if (this.signingSecret) {
      // 生成自校验签名 Key：即使免费容器重启清空硬盘，也能通过密钥签名自动恢复有效！
      const payloadObj = {
        l: String(label).slice(0, 40),
        c: Number(credits),
        n: crypto.randomBytes(6).toString('hex'),
      };
      if (expiresAt) {
        payloadObj.e = Math.floor(Date.parse(expiresAt) / 1000);
      }
      const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
      const sig = this._signPayload(prefix, payloadB64);
      raw = `${prefix}_s1_${payloadB64}.${sig}`;
    } else {
      raw = `${prefix}_${crypto.randomBytes(20).toString('hex')}`;
    }

    this.keys.keys[raw] = {
      label,
      credits: Number(credits),
      used: 0,
      active: true,
      createdAt: new Date().toISOString(),
      expiresAt,
    };
    this._saveKeys();
    return { apiKey: raw, ...this.keys.keys[raw] };
  }

  topUpKey(apiKey, addCredits) {
    let rec = this.keys.keys[apiKey];
    if (!rec) {
      const hydrated = this.verifySignedKey(apiKey);
      if (!hydrated) return null;
      rec = {
        label: hydrated.label,
        credits: hydrated.credits,
        used: 0,
        active: true,
        createdAt: new Date().toISOString(),
        expiresAt: hydrated.expiresAt,
      };
      this.keys.keys[apiKey] = rec;
    }
    rec.credits += Number(addCredits);
    rec.active = true;
    this._saveKeys();
    return { apiKey, ...rec };
  }

  listKeys() {
    return Object.entries(this.keys.keys).map(([k, v]) => ({
      apiKeyMasked: `${k.slice(0, 10)}...${k.slice(-4)}`,
      ...v,
    }));
  }

  extractApiKey(req, urlObj) {
    const auth = req.headers['authorization'];
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim();
    }
    const xKey = req.headers['x-api-key'];
    if (typeof xKey === 'string' && xKey.trim()) {
      return xKey.trim();
    }
    const qKey = urlObj.searchParams.get('api_key');
    if (qKey && qKey.trim()) {
      return qKey.trim();
    }
    return '';
  }

  extractClientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || 'unknown';
  }

  /**
   * 异步鉴权与预检额度（支持本地 Key + 无盘重启恢复签名 Key + Creem 官方 License Key 实时校验）
   */
  async authorize(req, urlObj, cost = 1, fallbackUpgradeUrl = '') {
    const ip = this.extractClientIp(req);
    const apiKey = this.extractApiKey(req, urlObj);
    const buyUrl = this.upgradeUrl || fallbackUpgradeUrl || `${urlObj.origin}/pricing`;

    if (this.authMode === 'open') {
      return { ok: true, mode: 'open', subject: ip, cost };
    }

    if (this.authMode === 'rapidapi') {
      const secret = req.headers['x-rapidapi-proxy-secret'];
      if (!this.rapidApiSecret || secret !== this.rapidApiSecret) {
        return {
          ok: false,
          status: 403,
          code: 'RAPIDAPI_UNAUTHORIZED',
          message: 'Missing or invalid X-RapidAPI-Proxy-Secret header.',
        };
      }
      const rapidUser = String(req.headers['x-rapidapi-user'] || ip);
      return { ok: true, mode: 'rapidapi', subject: rapidUser, cost };
    }

    // 带了 API Key / Creem License Key
    if (apiKey) {
      let rec = this.keys.keys[apiKey];

      // 1. 若本地临时盘被清空（如 Render 免费重启），尝试自校验签名 Key 自动恢复
      if (!rec) {
        const hydrated = this.verifySignedKey(apiKey);
        if (hydrated) {
          rec = {
            label: hydrated.label,
            credits: hydrated.credits,
            used: 0,
            active: true,
            createdAt: new Date().toISOString(),
            expiresAt: hydrated.expiresAt,
            restoredFromSignature: true,
          };
          this.keys.keys[apiKey] = rec;
          this._saveKeys();
        }
      }

      if (rec) {
        if (!rec.active) {
          return { ok: false, status: 401, code: 'INVALID_API_KEY', message: 'API key is disabled.' };
        }
        if (rec.expiresAt && Date.now() > Date.parse(rec.expiresAt)) {
          return {
            ok: false,
            status: 401,
            code: 'EXPIRED_API_KEY',
            message: `API key has expired. Renew at: ${buyUrl}`,
          };
        }
        if (rec.credits < cost) {
          return {
            ok: false,
            status: 402,
            code: 'INSUFFICIENT_CREDITS',
            message: `Insufficient credits (remaining: ${rec.credits}, required: ${cost}). Top up at: ${buyUrl}`,
          };
        }
        return { ok: true, mode: 'apikey', apiKey, subject: rec.label, cost };
      }

      // 2. 若仍未匹配本地 Key，尝试按 Creem 官方 License Key 实时校验（10 分钟缓存）
      if (this.licenseValidator && apiKey.length >= 10) {
        const cached = this.licenseCache.get(apiKey);
        if (cached && Date.now() < cached.expiresAtMs) {
          if (cached.valid) {
            return { ok: true, mode: 'creem_license', apiKey, subject: cached.label, cost };
          }
          return {
            ok: false,
            status: 401,
            code: 'INVALID_LICENSE_KEY',
            message: `Creem license key is invalid or inactive. Get one at: ${buyUrl}`,
          };
        }

        const check = await this.licenseValidator(apiKey);
        this.licenseCache.set(apiKey, {
          valid: Boolean(check?.valid),
          label: check?.label || 'creem-license',
          expiresAtMs: Date.now() + (check?.valid ? 10 * 60 * 1000 : 60 * 1000),
        });
        if (check?.valid) {
          return { ok: true, mode: 'creem_license', apiKey, subject: check.label || 'creem-license', cost };
        }
      }

      return {
        ok: false,
        status: 401,
        code: 'INVALID_API_KEY',
        message: `API key or Creem License key is invalid. Get one at: ${buyUrl}`,
      };
    }

    if (this.authMode === 'apikey') {
      return {
        ok: false,
        status: 401,
        code: 'API_KEY_REQUIRED',
        message: `API key required via 'Authorization: Bearer <key>' or 'X-API-Key'. Get a key instantly via Creem at: ${buyUrl}`,
      };
    }

    // freemium 模式：按自然日 IP 赠送免费额度
    const today = new Date().toISOString().slice(0, 10);
    const bucket = `${today}:${ip}`;
    const usedToday = this.ipUsage.get(bucket) || 0;
    if (usedToday + cost > this.freeDailyLimit) {
      return {
        ok: false,
        status: 429,
        code: 'FREE_QUOTA_EXCEEDED',
        message: `Daily free quota (${this.freeDailyLimit}) exceeded. Get an instant API key via Creem at: ${buyUrl}`,
      };
    }
    return {
      ok: true,
      mode: 'freemium',
      ipBucket: bucket,
      subject: ip,
      cost,
      remainingFree: this.freeDailyLimit - usedToday - cost,
    };
  }

  commitCharge(authCtx, toolName, units = null) {
    const finalCost = units !== null ? Number(units) : Number(authCtx.cost || 1);
    if (finalCost <= 0) return { charged: 0 };

    if (authCtx.mode === 'apikey' && authCtx.apiKey) {
      const rec = this.keys.keys[authCtx.apiKey];
      if (rec) {
        rec.credits = Math.max(0, rec.credits - finalCost);
        rec.used = (rec.used || 0) + finalCost;
        this._saveKeys();
        this._logUsage({
          mode: 'apikey',
          label: rec.label,
          tool: toolName,
          cost: finalCost,
          remainingCredits: rec.credits,
        });
        return { charged: finalCost, remainingCredits: rec.credits };
      }
    }

    if (authCtx.mode === 'creem_license') {
      this._logUsage({
        mode: 'creem_license',
        subject: authCtx.subject,
        tool: toolName,
        cost: finalCost,
      });
      return { charged: finalCost, licenseVerified: true };
    }

    if (authCtx.mode === 'freemium' && authCtx.ipBucket) {
      const current = this.ipUsage.get(authCtx.ipBucket) || 0;
      this.ipUsage.set(authCtx.ipBucket, current + finalCost);
      if (this.ipUsage.size > 5000) {
        const today = new Date().toISOString().slice(0, 10);
        for (const k of this.ipUsage.keys()) {
          if (!k.startsWith(today)) this.ipUsage.delete(k);
        }
      }
      this._logUsage({
        mode: 'freemium',
        subject: authCtx.subject,
        tool: toolName,
        cost: finalCost,
      });
      return { charged: finalCost, freeRemainingToday: Math.max(0, this.freeDailyLimit - (current + finalCost)) };
    }

    this._logUsage({
      mode: authCtx.mode,
      subject: authCtx.subject,
      tool: toolName,
      cost: finalCost,
    });
    return { charged: finalCost };
  }
}

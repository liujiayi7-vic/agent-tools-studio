import http from 'node:http';
import crypto from 'node:crypto';
import { KeyStore } from './key_store.mjs';
import { CreemBillingManager } from './creem.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, Mcp-Session-Id, MCP-Protocol-Version, X-Admin-Token, X-RapidAPI-Proxy-Secret, X-RapidAPI-User',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id',
    ...extraHeaders,
  });
  res.end(payload);
}

async function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body exceeds 2 MB limit.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON payload.'), { status: 400 });
  }
}

/**
 * 统一的双协议服务网关：
 * - Streamable HTTP MCP 协议 (/mcp)  -> 适配魔搭 MCP、阿里云百炼、Claude、Cursor、n8n
 * - REST OpenAPI 3.1 接口 (/v1/*, /openapi.json) -> 适配扣子 Coze、Dify、RapidAPI、阿里云市场
 * - 管理接口 (/admin/keys) -> 自动化发卡 / 充值对接
 */
export function createAgentServiceServer({
  serviceName,
  serviceVersion = '1.0.0',
  description = '',
  tools = [],
  mcpMounts = [],
  openApiSpec,
  customRoutes = [],
  keyStoreOptions = {},
  creemOptions = {},
  keyPrefix = 'atk',
}) {
  const mergedKeyOpts = {
    signingSecret: keyStoreOptions.signingSecret || creemOptions.webhookSecret || undefined,
    ...keyStoreOptions,
  };
  const keyStore = new KeyStore(mergedKeyOpts);
  const creem = new CreemBillingManager({
    serviceName,
    keyStore,
    dataDir: keyStore.dataDir,
    keyPrefix,
    options: creemOptions,
  });

  // 合并主服务与额外独立挂载的 MCP 服务（实现单容器多独立 MCP 入口，0 额外服务器费）
  const allMcpEndpoints = [
    { path: '/mcp', serviceName, serviceVersion, description, tools },
    ...mcpMounts.map((m) => ({
      path: m.path,
      serviceName: m.serviceName || serviceName,
      serviceVersion: m.serviceVersion || serviceVersion,
      description: m.description || description,
      tools: m.tools || [],
    })),
  ];
  const mcpMountMap = new Map(
    allMcpEndpoints.map((ep) => [
      ep.path,
      { ...ep, toolMap: new Map(ep.tools.map((t) => [t.name, t])) },
    ])
  );
  const allRestTools = [...tools, ...mcpMounts.flatMap((m) => m.tools || [])];
  const sessions = new Set();

  async function handleJsonRpcItem(msg, req, urlObj, baseUrl, mount) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
      };
    }

    const { id, method, params } = msg;

    // 通知类消息无需响应体
    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'initialize') {
      const requestedVersion = params?.protocolVersion || '2025-03-26';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: mount.serviceName, version: mount.serviceVersion },
          instructions: mount.description,
        },
        _newSession: true,
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: mount.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const args = params?.arguments ?? {};
      const tool = mount.toolMap.get(toolName);
      if (!tool) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        };
      }

      const estimatedCost = typeof tool.estimateCost === 'function' ? tool.estimateCost(args) : 1;
      const auth = await keyStore.authorize(req, urlObj, estimatedCost, `${baseUrl}/pricing`);
      if (!auth.ok) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: auth.code, message: auth.message }) }],
          },
        };
      }

      try {
        const output = await tool.execute(args, { baseUrl, req });
        const actualCost = typeof tool.computeActualCost === 'function' ? tool.computeActualCost(output) : estimatedCost;
        const billing = keyStore.commitCharge(auth, toolName, actualCost);
        const enriched = { ...output, _billing: billing };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(enriched, null, 2) }],
            structuredContent: enriched,
            isError: false,
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: 'EXECUTION_FAILED', message: err.message || 'Tool execution error' }) }],
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, Mcp-Session-Id, MCP-Protocol-Version, X-Admin-Token, X-RapidAPI-Proxy-Secret, X-RapidAPI-User',
          'Access-Control-Expose-Headers': 'Mcp-Session-Id',
        });
        res.end();
        return;
      }

      const host = req.headers.host || '127.0.0.1';
      const proto = req.headers['x-forwarded-proto'] || 'http';
      const baseUrl = process.env.PUBLIC_BASE_URL || `${proto}://${host}`;
      const urlObj = new URL(req.url || '/', baseUrl);
      const pathname = urlObj.pathname;

      // 1. 健康检查与服务元信息
      if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
        sendJson(res, 200, {
          status: 'ok',
          service: serviceName,
          version: serviceVersion,
          authMode: keyStore.authMode,
          creemConfigured: Boolean(creem.webhookSecret || creem.products.length > 0),
          endpoints: {
            mcp: `${baseUrl}/mcp`,
            mcpMounts: allMcpEndpoints.map((ep) => ({
              service: ep.serviceName,
              url: `${baseUrl}${ep.path}`,
              tools: ep.tools.map((t) => t.name),
            })),
            openapi: `${baseUrl}/openapi.json`,
            pricing: `${baseUrl}/pricing`,
            creemWebhook: `${baseUrl}/webhooks/creem`,
            tools: allRestTools.map((t) => ({ name: t.name, restPath: t.restPath })),
          },
        });
        return;
      }

      // 1b. Creem 自助购买页、Checkout 创建、Webhook 自动发卡与付款成功领 Key 页
      if (req.method === 'GET' && (pathname === '/pricing' || pathname === '/buy')) {
        sendHtml(res, 200, creem.renderPricingHtml(baseUrl));
        return;
      }

      if (req.method === 'POST' && pathname === '/billing/creem/checkout') {
        const body = await readJsonBody(req);
        const session = await creem.createCheckout({
          productId: body.productId,
          existingApiKey: body.existingApiKey || '',
          baseUrl,
        });
        sendJson(res, 200, session);
        return;
      }

      if (req.method === 'POST' && (pathname === '/webhooks/creem' || pathname === '/webhook/creem')) {
        const rawBody = await readRawBody(req);
        const sig = req.headers['creem-signature'];
        const result = creem.handleWebhook(rawBody, sig);
        sendJson(res, result.status || 200, result);
        return;
      }

      if (req.method === 'GET' && pathname === '/billing/success') {
        const orderToken = urlObj.searchParams.get('order') || urlObj.searchParams.get('request_id') || '';
        const checkoutId = urlObj.searchParams.get('checkout_id') || '';
        sendHtml(res, 200, creem.renderSuccessHtml({ orderToken, checkoutId, baseUrl }));
        return;
      }

      if (req.method === 'GET' && pathname === '/billing/order-status') {
        const orderToken = urlObj.searchParams.get('order') || urlObj.searchParams.get('request_id') || '';
        const checkoutId = urlObj.searchParams.get('checkout_id') || '';
        const order = creem.getOrderStatus({ orderToken, checkoutId });
        if (!order) {
          sendJson(res, 404, { status: 'not_found' });
          return;
        }
        sendJson(res, 200, {
          status: order.status,
          apiKey: order.status === 'fulfilled' ? order.apiKey : undefined,
          creditsAdded: order.creditsAdded,
          remainingCredits: order.remainingCredits,
        });
        return;
      }

      // 2. OpenAPI 3.1 规范（供扣子 Coze / Dify / RapidAPI 导入）
      if (req.method === 'GET' && pathname === '/openapi.json') {
        const spec = typeof openApiSpec === 'function' ? openApiSpec(baseUrl) : openApiSpec;
        sendJson(res, 200, spec);
        return;
      }

      // 3. 自定义路由（如 PDF 下载链接）
      for (const route of customRoutes) {
        if (route.method === req.method && route.match(pathname)) {
          await route.handler(req, res, { pathname, urlObj, baseUrl, keyStore });
          return;
        }
      }

      // 4. 管理员发卡/充值接口（自动化发卡对接用）
      if (pathname === '/admin/keys') {
        const token = req.headers['x-admin-token'];
        if (!keyStore.adminToken || token !== keyStore.adminToken) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Valid X-Admin-Token required.' });
          return;
        }
        if (req.method === 'GET') {
          sendJson(res, 200, { keys: keyStore.listKeys() });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          if (body.action === 'topup' && body.apiKey) {
            const updated = keyStore.topUpKey(body.apiKey, body.credits || 100);
            if (!updated) {
              sendJson(res, 404, { error: 'NOT_FOUND', message: 'API key not found.' });
              return;
            }
            sendJson(res, 200, updated);
            return;
          }
          const created = keyStore.createKey({
            label: body.label || 'customer',
            credits: body.credits || 100,
            expiresAt: body.expiresAt || null,
          });
          sendJson(res, 201, created);
          return;
        }
      }

      // 5. Streamable HTTP MCP 协议入口 (/mcp 及所有独立子入口 /mcp/*)
      const activeMount = mcpMountMap.get(pathname);
      if (activeMount) {
        if (req.method === 'DELETE') {
          const sid = req.headers['mcp-session-id'];
          if (sid) sessions.delete(String(sid));
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method === 'GET') {
          sendJson(res, 200, {
            protocol: 'MCP Streamable HTTP (JSON-RPC 2.0)',
            service: activeMount.serviceName,
            version: activeMount.serviceVersion,
            tools: activeMount.tools.map((t) => t.name),
            hint: 'Send POST requests with JSON-RPC 2.0 payloads (initialize, tools/list, tools/call).',
          });
          return;
        }
        if (req.method === 'POST') {
          const payload = await readJsonBody(req);
          if (Array.isArray(payload)) {
            const results = [];
            let extraHeaders = {};
            for (const item of payload) {
              const r = await handleJsonRpcItem(item, req, urlObj, baseUrl, activeMount);
              if (r) {
                if (r._newSession) {
                  const sid = crypto.randomUUID();
                  sessions.add(sid);
                  extraHeaders['Mcp-Session-Id'] = sid;
                  delete r._newSession;
                }
                results.push(r);
              }
            }
            if (results.length === 0) {
              res.writeHead(202);
              res.end();
              return;
            }
            sendJson(res, 200, results, extraHeaders);
            return;
          }

          const result = await handleJsonRpcItem(payload, req, urlObj, baseUrl, activeMount);
          if (!result) {
            res.writeHead(202);
            res.end();
            return;
          }
          const extraHeaders = {};
          if (result._newSession) {
            const sid = crypto.randomUUID();
            sessions.add(sid);
            extraHeaders['Mcp-Session-Id'] = sid;
            delete result._newSession;
          }
          sendJson(res, 200, result, extraHeaders);
          return;
        }
      }

      // 6. 标准 REST API 路由 (/v1/...)
      for (const tool of allRestTools) {
        if (req.method === 'POST' && pathname === tool.restPath) {
          const args = await readJsonBody(req);
          const estimatedCost = typeof tool.estimateCost === 'function' ? tool.estimateCost(args) : 1;
          const auth = await keyStore.authorize(req, urlObj, estimatedCost, `${baseUrl}/pricing`);
          if (!auth.ok) {
            sendJson(res, auth.status || 401, { error: auth.code, message: auth.message });
            return;
          }
          const output = await tool.execute(args, { baseUrl, req });
          const actualCost = typeof tool.computeActualCost === 'function' ? tool.computeActualCost(output) : estimatedCost;
          const billing = keyStore.commitCharge(auth, tool.name, actualCost);
          sendJson(res, 200, { ok: true, data: output, billing });
          return;
        }
      }

      sendJson(res, 404, { error: 'NOT_FOUND', message: `Route not found: ${req.method} ${pathname}` });
    } catch (err) {
      const status = err?.status || 500;
      sendJson(res, status, {
        error: status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message: err?.message || 'Unexpected server error.',
      });
    }
  });

  return { server, keyStore, creem };
}

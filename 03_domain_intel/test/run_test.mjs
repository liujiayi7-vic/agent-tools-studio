import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { isPrivateOrReservedIp, normalizeTargetUrl } from '../core/analyzer.mjs';
import { createDomainIntelServer } from '../adapters/server.mjs';

function startMockCompanySite() {
  return new Promise((resolve) => {
    const mockServer = http.createServer((req, res) => {
      const url = req.url || '/';
      if (url === '/' || url === '/index.html') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          Server: 'cloudflare',
          'cf-ray': 'mock-ray-123',
          'x-powered-by': 'Next.js',
        });
        res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <title>MockSaaS AI — Workflow Automation</title>
  <meta name="description" content="Enterprise AI workflow platform built with Next.js and Stripe for automated B2B teams." />
  <meta property="og:title" content="MockSaaS AI" />
  <meta property="og:description" content="Enterprise AI workflow platform" />
  <link rel="canonical" href="https://mocksaas.example/" />
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"SoftwareApplication","name":"MockSaaS AI","applicationCategory":"BusinessApplication"}</script>
  <script src="https://js.stripe.com/v3/"></script>
  <script src="https://js.hs-scripts.com/123456.js"></script>
  <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC1234567"></script>
</head>
<body>
  <nav>
    <a href="/pricing">Pricing</a>
    <a href="/careers">Careers</a>
    <a href="/docs">API Docs</a>
    <a href="/contact">Contact</a>
    <a href="/login">Sign In</a>
  </nav>
  <main>
    <h1>MockSaaS AI Workflow Platform</h1>
    <p>Automate your <strong>B2B sales</strong> and document generation with zero maintenance overhead and full API support for modern AI agents.</p>
    <h2>Pricing Comparison</h2>
    <table>
      <tr><th>Plan</th><th>Price</th><th>Calls</th></tr>
      <tr><td>Starter</td><td>$9</td><td>1,000</td></tr>
      <tr><td>Pro</td><td>$29</td><td>5,000</td></tr>
    </table>
    <pre><code>curl https://mocksaas.example/api</code></pre>
  </main>
  <footer>
    <a href="https://linkedin.com/company/mocksaas-ai">LinkedIn</a>
    <a href="https://github.com/mocksaas-ai">GitHub</a>
    <span>沪ICP备2026001234号-1</span>
    <img src="logo@2x.png" alt="MockSaaS Logo" />
  </footer>
</body>
</html>`);
        return;
      }

      if (url === '/contact') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body>Email our team at sales@mocksaas.example or support@mocksaas.example</body></html>');
        return;
      }

      if (url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('User-agent: GPTBot\nAllow: /\n\nUser-agent: CCBot\nDisallow: /\n\nSitemap: https://mocksaas.example/sitemap.xml\n');
        return;
      }

      if (url === '/llms.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('# MockSaaS AI\n> Enterprise automation documentation for LLMs and AI agents.\n');
        return;
      }

      if (url === '/pricing' || url === '/careers' || url === '/sitemap.xml') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('OK');
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    mockServer.listen(0, '127.0.0.1', () => {
      resolve({ mockServer, port: mockServer.address().port });
    });
  });
}

async function main() {
  console.log('=== [Tool 3] Company Domain Intel Radar 端到端测试开始 ===');

  // 1. SSRF 严防内网与元数据地址测试
  for (const badIp of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.10', '169.254.169.254', '::1', 'fc00::1', 'fe80::1']) {
    assert.equal(isPrivateOrReservedIp(badIp), true, `Must block private IP: ${badIp}`);
  }
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false, 'Public IP should be allowed');
  assert.throws(() => normalizeTargetUrl('http://169.254.169.254/latest/meta-data/'), /not a public domain/i);
  assert.throws(() => normalizeTargetUrl('http://localhost:8080'), /not a public domain/i);
  console.log('  [PASS] 1. SSRF 安全防护（拦截回环/私网/云元数据 IP）');

  // 2. 启动本机模拟公司官网 + Domain Intel 服务端
  const { mockServer, port: mockPort } = await startMockCompanySite();
  const mockUrl = `http://127.0.0.1:${mockPort}`;

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-intel-test-'));
  const creemSecret = 'whsec_test_intel_secret_2026';
  const { server } = createDomainIntelServer({
    dataDir: tmpDataDir,
    allowLocalhostForTest: true,
    keyStoreOptions: {
      authMode: 'freemium',
      freeDailyLimit: 2,
      adminToken: 'intel-admin-secret',
    },
    creemOptions: {
      webhookSecret: creemSecret,
      products: [{ id: 'prod_intel_1000', name: '1000 Domains Pack', priceLabel: '$9', credits: 1000, type: 'one_time' }],
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 2a. Health & OpenAPI
    const health = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(health.status, 'ok');
    const openapi = await (await fetch(`${baseUrl}/openapi.json`)).json();
    assert.ok(openapi.paths['/v1/analyze-domain'] && openapi.paths['/v1/batch-analyze']);
    console.log('  [PASS] 2a. /health 与 /openapi.json 校验通过');

    // 2b. MCP tools/list & tools/call
    const listJson = await (
      await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      })
    ).json();
    assert.equal(listJson.result.tools.length, 2);

    const mcpCall = await (
      await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'analyze_company_domain',
            arguments: { domain: mockUrl, probeSubpages: true },
          },
        }),
      })
    ).json();

    assert.equal(mcpCall.result.isError, false);
    const data = mcpCall.result.structuredContent;
    const techNames = data.techStack.map((t) => t.name);

    assert.ok(techNames.includes('Next.js'), 'Should detect Next.js');
    assert.ok(techNames.includes('Stripe'), 'Should detect Stripe');
    assert.ok(techNames.includes('HubSpot'), 'Should detect HubSpot');
    assert.ok(techNames.includes('Google Analytics 4'), 'Should detect GA4');
    assert.ok(techNames.includes('Cloudflare'), 'Should detect Cloudflare header');
    assert.equal(data.commercialSignals.hasPricingPage, true);
    assert.equal(data.commercialSignals.hasCareersPage, true);
    assert.equal(data.commercialSignals.hasDeveloperDocs, true);
    assert.equal(data.commercialSignals.hasLlmsTxt, true);
    assert.ok(data.commercialSignals.robotsAi.blockedAiBots.includes('CCBot'));
    assert.ok(data.commercialSignals.robotsAi.allowedAiBots.includes('GPTBot'));
    assert.ok(data.contacts.emails.includes('sales@mocksaas.example'), 'Should extract email from /contact');
    assert.ok(!data.contacts.emails.some((e) => e.endsWith('.png')), 'Must filter out image filename false positives');
    assert.ok(data.contacts.icpFilings.includes('沪ICP备2026001234号-1'), 'Should extract China ICP filing');
    assert.ok(data.contacts.socials.linkedin?.length > 0 && data.contacts.socials.github?.length > 0);
    assert.ok(data.commercialMaturity.score >= 70, `Expected high score, got ${data.commercialMaturity.score}`);
    console.log(
      `  [PASS] 2b. MCP 单域名全维度背调通过 (识别技术栈=${techNames.join(', ')}, 商业成熟度=${data.commercialMaturity.score}/100)`
    );

    // 2c. 管理员发付费 Key + 批量背调验证（1 成功 + 1 失败 -> 仅扣 1 点！）
    const keyRes = await (
      await fetch(`${baseUrl}/admin/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': 'intel-admin-secret' },
        body: JSON.stringify({ label: 'sdr-client', credits: 10 }),
      })
    ).json();

    const batchRes = await (
      await fetch(`${baseUrl}/v1/batch-analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': keyRes.apiKey },
        body: JSON.stringify({ domains: [mockUrl, 'http://127.0.0.1:1'] }),
      })
    ).json();

    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.data.succeededCount, 1);
    assert.equal(batchRes.data.failedCount, 1);
    assert.equal(batchRes.billing.charged, 1, 'Failed domain must NOT be billed');
    assert.equal(batchRes.billing.remainingCredits, 9);
    console.log('  [PASS] 2c. 批量背调与“失败不扣费”计费校验通过 (10 -> 9)');

    // 2d. 免费额度用完拦截 (之前 MCP 消耗了 1 次，再消耗 1 次后第 3 次返回 429)
    const free2 = await fetch(`${baseUrl}/v1/analyze-domain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: mockUrl }),
    });
    assert.equal(free2.status, 200);

    const free3 = await fetch(`${baseUrl}/v1/analyze-domain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: mockUrl }),
    });
    assert.equal(free3.status, 429);
    const free3Body = await free3.json();
    assert.ok(free3Body.message.includes('/pricing'), '429 response must include Creem /pricing link');
    console.log('  [PASS] 2d. 免费额度超限自动拦截 (HTTP 429) 并附带 Creem 购买链接');

    // 2e. Creem 签名 Webhook 自动发卡 + 立即调用域名背调扣点
    const payload = JSON.stringify({
      id: 'evt_intel_001',
      eventType: 'checkout.completed',
      object: {
        id: 'ch_intel_001',
        request_id: 'ord_intel_demo',
        product: { id: 'prod_intel_1000' },
        customer: { email: 'sdr@agency.io' },
        units: 1,
      },
    });
    const sig = crypto.createHmac('sha256', creemSecret).update(Buffer.from(payload, 'utf8')).digest('hex');
    const whRes = await (
      await fetch(`${baseUrl}/webhooks/creem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'creem-signature': sig },
        body: payload,
      })
    ).json();
    assert.equal(whRes.ok, true);
    assert.ok(whRes.result.apiKey.startsWith('intk_'));
    assert.equal(whRes.result.remainingCredits, 1000);

    const creemAnalyze = await (
      await fetch(`${baseUrl}/v1/analyze-domain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': whRes.result.apiKey },
        body: JSON.stringify({ domain: mockUrl }),
      })
    ).json();
    assert.equal(creemAnalyze.ok, true);
    assert.equal(creemAnalyze.billing.remainingCredits, 999);
    console.log('  [PASS] 2e. Creem 自动签发 Key 并完成背调扣点 (1000 -> 999)');

    // 2f. 新增独立 MCP 入口 1: /mcp/web-reader + /openapi/web-reader.json（共用同一 Creem Key: 999 -> 998）
    const wrSpec = await (await fetch(`${baseUrl}/openapi/web-reader.json`)).json();
    assert.equal(wrSpec.openapi, '3.0.1');
    assert.ok(wrSpec.paths['/v1/web-to-markdown'].post.responses['200'].content['application/json'].schema);

    const wrMcp = await (
      await fetch(`${baseUrl}/mcp/web-reader`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': whRes.result.apiKey },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: { name: 'extract_web_to_markdown', arguments: { url: mockUrl } },
        }),
      })
    ).json();
    assert.equal(wrMcp.result.isError, false);
    const wrData = wrMcp.result.structuredContent;
    assert.ok(wrData.markdown.includes('# MockSaaS AI Workflow Platform'));
    assert.ok(wrData.markdown.includes('| Plan | Price | Calls |'));
    assert.equal(wrData.tables.length, 1);
    assert.equal(wrData.tables[0].rows[0][0], 'Starter');
    assert.ok(!wrData.markdown.includes('沪ICP备'), 'Footer noise should be stripped in mainContentOnly mode');
    assert.equal(wrData._billing.remainingCredits, 998);
    console.log(`  [PASS] 2f. /mcp/web-reader 网页转干净 Markdown + 表格提取通过 (降噪=${wrData.stats.noiseReductionPercent}%, 余额 999 -> 998)`);

    // 2g. 新增独立 MCP 入口 2: /mcp/geo-audit + /openapi/geo-audit.json（共用同一 Creem Key: 998 -> 997）
    const geoSpec = await (await fetch(`${baseUrl}/openapi/geo-audit.json`)).json();
    assert.equal(geoSpec.openapi, '3.0.1');
    assert.ok(geoSpec.paths['/v1/geo-audit'].post.responses['200'].content['application/json'].schema);

    const geoMcp = await (
      await fetch(`${baseUrl}/mcp/geo-audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': whRes.result.apiKey },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: { name: 'audit_website_geo', arguments: { url: mockUrl } },
        }),
      })
    ).json();
    assert.equal(geoMcp.result.isError, false);
    const geoData = geoMcp.result.structuredContent;
    assert.ok(geoData.geoScore.total >= 70, `Expected high GEO score, got ${geoData.geoScore.total}`);
    assert.equal(geoData.discoveryFiles.hasLlmsTxt, true);
    assert.equal(geoData.discoveryFiles.hasSitemapXml, true);
    assert.ok(geoData.structuredData.schemaTypes.includes('SoftwareApplication'));
    assert.ok(geoData.aiCrawlerPolicy.blockedBots.includes('CCBot'));
    assert.equal(geoData._billing.remainingCredits, 997);
    console.log(`  [PASS] 2g. /mcp/geo-audit 网站 GEO 体检通过 (总分=${geoData.geoScore.total}/100, 等级=${geoData.geoScore.grade}, 余额 998 -> 997)`);
  } finally {
    server.close();
    mockServer.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }

  console.log('=== [Tool 3] 全部验收通过 ===\n');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

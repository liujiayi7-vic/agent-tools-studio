import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyzeDomain } from '../core/analyzer.mjs';
import { extractWebToMarkdown } from '../core/web_reader.mjs';
import { auditWebsiteGeo } from '../core/geo_auditor.mjs';
import { createAgentServiceServer } from './gateway.mjs';

const STANDARD_JSON_RESPONSE = {
  200: {
    description: 'Successful JSON response',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object' },
            billing: { type: 'object' },
          },
        },
      },
    },
  },
};

export function createDomainIntelServer(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
  const allowLocalhostForTest = Boolean(options.allowLocalhostForTest);

  // === 1. 原有主工具组：Company Domain Intel (/mcp) ===
  const domainIntelTools = [
    {
      name: 'analyze_company_domain',
      restPath: '/v1/analyze-domain',
      description:
        'Analyze any public company website domain and return structured B2B intelligence for AI agents: 65+ tech-stack fingerprints (Shopify, Stripe, HubSpot, Next.js, Aliyun, WeCom, etc.), commercial signals (pricing page, careers/hiring page, API docs, login portal, llms.txt, AI bot robots.txt rules), email infrastructure (MX/SPF/DMARC), public contact emails, social links, China ICP filing, and a 0-100 commercial maturity score.',
      inputSchema: {
        type: 'object',
        properties: {
          domain: {
            type: 'string',
            description: 'Public company domain or URL, e.g. "stripe.com" or "https://example.com".',
          },
          probeSubpages: {
            type: 'boolean',
            default: true,
            description: 'Whether to run lightweight probes for robots.txt, llms.txt, /pricing, /careers, and contact email.',
          },
          timeoutMs: { type: 'integer', default: 8000, minimum: 2000, maximum: 20000 },
        },
        required: ['domain'],
      },
      async execute(args) {
        return analyzeDomain(args.domain, {
          probeSubpages: args.probeSubpages !== false,
          timeoutMs: args.timeoutMs || 8000,
          allowLocalhostForTest,
        });
      },
    },
    {
      name: 'batch_analyze_domains',
      restPath: '/v1/batch-analyze',
      description:
        'Analyze up to 20 company domains concurrently for AI SDR lead qualification or competitor monitoring. Only successfully analyzed domains consume credits.',
      inputSchema: {
        type: 'object',
        properties: {
          domains: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            maxItems: 20,
            description: 'List of up to 20 public company domains or URLs.',
          },
          probeSubpages: { type: 'boolean', default: true },
          timeoutMs: { type: 'integer', default: 8000 },
        },
        required: ['domains'],
      },
      estimateCost(args) {
        const list = Array.isArray(args.domains) ? args.domains : [];
        return Math.max(1, Math.min(list.length, 20));
      },
      computeActualCost(output) {
        return Number(output?.succeededCount || 0);
      },
      async execute(args) {
        const list = Array.isArray(args.domains)
          ? [...new Set(args.domains.map((s) => String(s).trim()).filter(Boolean))].slice(0, 20)
          : [];
        if (list.length === 0) {
          throw Object.assign(new Error('`domains` must contain at least one domain.'), { status: 400 });
        }

        const results = await Promise.all(
          list.map(async (domain) => {
            try {
              const intel = await analyzeDomain(domain, {
                probeSubpages: args.probeSubpages !== false,
                timeoutMs: args.timeoutMs || 8000,
                allowLocalhostForTest,
              });
              return { status: 'ok', input: domain, ...intel };
            } catch (err) {
              return { status: 'error', input: domain, error: err.message };
            }
          })
        );

        const succeededCount = results.filter((r) => r.status === 'ok').length;
        return {
          totalRequested: list.length,
          succeededCount,
          failedCount: list.length - succeededCount,
          results,
        };
      },
    },
  ];

  // === 2. 新增独立工具组：Web-to-Markdown Reader (/mcp/web-reader) ===
  const webReaderTools = [
    {
      name: 'extract_web_to_markdown',
      restPath: '/v1/web-to-markdown',
      description:
        'Convert any public webpage URL into clean, token-efficient Markdown for LLMs and AI agents. Strips navigation, ads, scripts, and footer noise; extracts structured HTML tables into JSON + GFM tables; returns metadata, resolved links, noise-reduction %, and estimated LLM token count.',
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'Public webpage URL to read and convert to clean Markdown, e.g. "https://example.com/article".',
          },
          mainContentOnly: {
            type: 'boolean',
            default: true,
            description: 'Focus on <main>/<article> and strip nav/footer/aside boilerplate.',
          },
          includeTables: {
            type: 'boolean',
            default: true,
            description: 'Return extracted HTML tables as structured JSON arrays in addition to Markdown.',
          },
          includeLinks: {
            type: 'boolean',
            default: true,
            description: 'Preserve resolved absolute links in Markdown and links array.',
          },
          maxChars: {
            type: 'integer',
            default: 40000,
            minimum: 500,
            maximum: 120000,
            description: 'Maximum Markdown characters to return.',
          },
        },
        required: ['url'],
      },
      async execute(args) {
        return extractWebToMarkdown(args.url, {
          mainContentOnly: args.mainContentOnly !== false,
          includeTables: args.includeTables !== false,
          includeLinks: args.includeLinks !== false,
          maxChars: args.maxChars || 40000,
          allowLocalhostForTest,
        });
      },
    },
    {
      name: 'batch_web_to_markdown',
      restPath: '/v1/batch-web-to-markdown',
      description:
        'Convert up to 10 public URLs concurrently into clean LLM-ready Markdown and structured tables. Failed/unreachable URLs are never billed.',
      inputSchema: {
        type: 'object',
        properties: {
          urls: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            maxItems: 10,
            description: 'List of up to 10 public URLs.',
          },
          mainContentOnly: { type: 'boolean', default: true },
          maxChars: { type: 'integer', default: 20000 },
        },
        required: ['urls'],
      },
      estimateCost(args) {
        const list = Array.isArray(args.urls) ? args.urls : [];
        return Math.max(1, Math.min(list.length, 10));
      },
      computeActualCost(output) {
        return Number(output?.succeededCount || 0);
      },
      async execute(args) {
        const list = Array.isArray(args.urls)
          ? [...new Set(args.urls.map((s) => String(s).trim()).filter(Boolean))].slice(0, 10)
          : [];
        if (list.length === 0) {
          throw Object.assign(new Error('`urls` must contain at least one URL.'), { status: 400 });
        }

        const results = await Promise.all(
          list.map(async (url) => {
            try {
              const doc = await extractWebToMarkdown(url, {
                mainContentOnly: args.mainContentOnly !== false,
                maxChars: args.maxChars || 20000,
                allowLocalhostForTest,
              });
              return { status: 'ok', input: url, ...doc };
            } catch (err) {
              return { status: 'error', input: url, error: err.message };
            }
          })
        );

        const succeededCount = results.filter((r) => r.status === 'ok').length;
        return {
          totalRequested: list.length,
          succeededCount,
          failedCount: list.length - succeededCount,
          results,
        };
      },
    },
  ];

  // === 3. 新增独立工具组：Website GEO & AI-Readiness Auditor (/mcp/geo-audit) ===
  const geoAuditTools = [
    {
      name: 'audit_website_geo',
      restPath: '/v1/geo-audit',
      description:
        'Audit any public website for GEO (Generative Engine Optimization) and AI-search readiness (ChatGPT, Claude, Perplexity, Google AI). Inspects robots.txt policies for 8 AI bots, /llms.txt, /sitemap.xml, JSON-LD Schema.org structured data, HTML-to-text signal/noise & token waste, SSR vs JS-SPA extractability, and outputs a 0-100 score (A-F grade) plus prioritized fixes.',
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'Public website URL or domain to audit, e.g. "https://stripe.com" or "linear.app".',
          },
          timeoutMs: { type: 'integer', default: 10000, minimum: 2000, maximum: 20000 },
        },
        required: ['url'],
      },
      async execute(args) {
        return auditWebsiteGeo(args.url, {
          timeoutMs: args.timeoutMs || 10000,
          allowLocalhostForTest,
        });
      },
    },
    {
      name: 'batch_audit_website_geo',
      restPath: '/v1/batch-geo-audit',
      description:
        'Run GEO / AI-readiness audits on up to 10 competitor or client websites concurrently for side-by-side comparison. Failed URLs are never billed.',
      inputSchema: {
        type: 'object',
        properties: {
          urls: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            maxItems: 10,
            description: 'List of up to 10 public website URLs or domains.',
          },
        },
        required: ['urls'],
      },
      estimateCost(args) {
        const list = Array.isArray(args.urls) ? args.urls : [];
        return Math.max(1, Math.min(list.length, 10));
      },
      computeActualCost(output) {
        return Number(output?.succeededCount || 0);
      },
      async execute(args) {
        const list = Array.isArray(args.urls)
          ? [...new Set(args.urls.map((s) => String(s).trim()).filter(Boolean))].slice(0, 10)
          : [];
        if (list.length === 0) {
          throw Object.assign(new Error('`urls` must contain at least one URL.'), { status: 400 });
        }

        const results = await Promise.all(
          list.map(async (url) => {
            try {
              const report = await auditWebsiteGeo(url, { allowLocalhostForTest });
              return { status: 'ok', input: url, ...report };
            } catch (err) {
              return { status: 'error', input: url, error: err.message };
            }
          })
        );

        const succeededCount = results.filter((r) => r.status === 'ok').length;
        return {
          totalRequested: list.length,
          succeededCount,
          failedCount: list.length - succeededCount,
          results,
        };
      },
    },
  ];

  // === OpenAPI 3.0.1 规范（显式 JSON 响应结构，兼容扣子 Coze / Dify / RapidAPI 一键导入） ===
  const domainIntelOpenApi = (baseUrl) => ({
    openapi: '3.0.1',
    info: {
      title: 'Company Domain Intel & Tech-Stack Radar API (企业官网技术栈与商机背调引擎)',
      version: '1.1.0',
      description:
        'Fast B2B company domain intelligence API & MCP server for AI SDR, lead enrichment, and competitor monitoring.',
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/v1/analyze-domain': {
        post: {
          operationId: 'analyzeCompanyDomain',
          summary: 'Analyze Single Company Domain (单企业官网技术栈与商机背调)',
          requestBody: { required: true, content: { 'application/json': { schema: domainIntelTools[0].inputSchema } } },
          responses: STANDARD_JSON_RESPONSE,
        },
      },
      '/v1/batch-analyze': {
        post: {
          operationId: 'batchAnalyzeDomains',
          summary: 'Batch Analyze up to 20 Company Domains (批量企业域名背调)',
          requestBody: { required: true, content: { 'application/json': { schema: domainIntelTools[1].inputSchema } } },
          responses: STANDARD_JSON_RESPONSE,
        },
      },
    },
  });

  const webReaderOpenApi = (baseUrl) => ({
    openapi: '3.0.1',
    info: {
      title: 'Web-to-Markdown AI Reader API (网页转 AI 干净 Markdown 与表格提取器)',
      version: '1.0.0',
      description:
        'Convert public webpages into clean, token-efficient Markdown and structured JSON tables for LLMs, RAG pipelines, Coze, and Dify.',
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/v1/web-to-markdown': {
        post: {
          operationId: 'extractWebToMarkdown',
          summary: 'Convert Webpage to Clean LLM Markdown & Tables (网页转干净 Markdown 与表格)',
          requestBody: { required: true, content: { 'application/json': { schema: webReaderTools[0].inputSchema } } },
          responses: STANDARD_JSON_RESPONSE,
        },
      },
      '/v1/batch-web-to-markdown': {
        post: {
          operationId: 'batchWebToMarkdown',
          summary: 'Batch Convert up to 10 Webpages to Clean Markdown (批量网页转干净 Markdown)',
          requestBody: { required: true, content: { 'application/json': { schema: webReaderTools[1].inputSchema } } },
          responses: STANDARD_JSON_RESPONSE,
        },
      },
    },
  });

  const geoAuditOpenApi = (baseUrl) => ({
    openapi: '3.0.1',
    info: {
      title: 'Website GEO & AI-Readiness Auditor API (网站 GEO / AI 可读性与 SEO 体检器)',
      version: '1.0.0',
      description:
        'Audit websites for ChatGPT/Claude/Perplexity AI-search readiness: robots.txt AI crawler rules, llms.txt, JSON-LD Schema.org, token signal/noise ratio, and prioritized GEO fixes.',
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/v1/geo-audit': {
        post: {
          operationId: 'auditWebsiteGeo',
          summary: 'Audit Website GEO & AI Search Readiness (网站 GEO / AI 可读性体检)',
          requestBody: { required: true, content: { 'application/json': { schema: geoAuditTools[0].inputSchema } } },
          responses: STANDARD_JSON_RESPONSE,
        },
      },
      '/v1/batch-geo-audit': {
        post: {
          operationId: 'batchAuditWebsiteGeo',
          summary: 'Batch GEO Audit up to 10 Websites (批量竞品网站 GEO 体检对比)',
          requestBody: { required: true, content: { 'application/json': { schema: geoAuditTools[1].inputSchema } } },
          responses: STANDARD_JSON_RESPONSE,
        },
      },
    },
  });

  const sendSpec = (res, spec) => {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(JSON.stringify(spec));
  };

  const customRoutes = [
    {
      method: 'GET',
      match: (p) => p === '/openapi/web-reader.json',
      handler: async (_req, res, { baseUrl }) => sendSpec(res, webReaderOpenApi(baseUrl)),
    },
    {
      method: 'GET',
      match: (p) => p === '/openapi/geo-audit.json',
      handler: async (_req, res, { baseUrl }) => sendSpec(res, geoAuditOpenApi(baseUrl)),
    },
  ];

  const mcpMounts = [
    {
      path: '/mcp/web-reader',
      serviceName: 'web-to-markdown-reader',
      serviceVersion: '1.0.0',
      description:
        'Convert public webpages into clean, token-efficient Markdown and structured JSON tables for LLMs & AI agents.',
      tools: webReaderTools,
    },
    {
      path: '/mcp/geo-audit',
      serviceName: 'website-geo-auditor',
      serviceVersion: '1.0.0',
      description:
        'Audit websites for GEO (Generative Engine Optimization) and AI-crawler readiness (robots.txt, llms.txt, JSON-LD, token noise ratio, 0-100 score).',
      tools: geoAuditTools,
    },
  ];

  const { server, keyStore, creem } = createAgentServiceServer({
    serviceName: 'company-domain-intel',
    serviceVersion: '1.1.0',
    description:
      'B2B company domain tech-stack, commercial signals, Web-to-Markdown reader, and Website GEO / AI-Readiness auditor for AI agents (one shared API key unlocks all 3 MCP endpoints).',
    tools: domainIntelTools,
    mcpMounts,
    openApiSpec: domainIntelOpenApi,
    customRoutes,
    keyStoreOptions: { dataDir, ...(options.keyStoreOptions || {}) },
    creemOptions: options.creemOptions || {},
    keyPrefix: 'intk',
  });

  return { server, keyStore, creem };
}

// 作为主入口直接启动（使用 pathToFileURL 兼容 Linux Docker 与 Windows）
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 3103);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createDomainIntelServer();
  server.listen(port, host, () => {
    console.log(`[web-intel-suite] Listening on http://${host}:${port}`);
    console.log(`  - MCP Domain Intel : http://${host}:${port}/mcp`);
    console.log(`  - MCP Web Reader   : http://${host}:${port}/mcp/web-reader`);
    console.log(`  - MCP GEO Auditor  : http://${host}:${port}/mcp/geo-audit`);
    console.log(`  - OpenAPI Specs    : /openapi.json | /openapi/web-reader.json | /openapi/geo-audit.json`);
  });
}

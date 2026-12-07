import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyzeDomain } from '../core/analyzer.mjs';
import { createAgentServiceServer } from './gateway.mjs';

export function createDomainIntelServer(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
  const allowLocalhostForTest = Boolean(options.allowLocalhostForTest);

  const tools = [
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
          timeoutMs: {
            type: 'integer',
            default: 8000,
            minimum: 2000,
            maximum: 20000,
          },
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
        const list = Array.isArray(args.domains) ? [...new Set(args.domains.map((s) => String(s).trim()).filter(Boolean))].slice(0, 20) : [];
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

  const openApiSpec = (baseUrl) => ({
    openapi: '3.1.0',
    info: {
      title: 'Company Domain Intel & Tech-Stack Radar API (企业官网技术栈与商机背调引擎)',
      version: '1.0.0',
      description:
        'Fast B2B company domain intelligence API & MCP server for AI SDR, lead enrichment, and competitor monitoring. Detects 65+ overseas & China tech fingerprints, pricing/hiring signals, DNS email providers, contacts, and ICP filings.',
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer' },
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
    },
    paths: {
      '/v1/analyze-domain': {
        post: {
          operationId: 'analyzeCompanyDomain',
          summary: 'Analyze Single Company Domain (单企业官网技术栈与商机背调)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: tools[0].inputSchema } },
          },
          responses: {
            200: { description: 'Structured company intelligence JSON.' },
          },
        },
      },
      '/v1/batch-analyze': {
        post: {
          operationId: 'batchAnalyzeDomains',
          summary: 'Batch Analyze up to 20 Company Domains (批量企业域名背调)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: tools[1].inputSchema } },
          },
          responses: {
            200: { description: 'Batch intelligence results.' },
          },
        },
      },
    },
  });

  const { server, keyStore, creem } = createAgentServiceServer({
    serviceName: 'company-domain-intel',
    serviceVersion: '1.0.0',
    description: 'B2B company domain tech-stack, commercial signals (pricing/careers/docs/llms.txt), DNS email provider, and public contact extractor for AI agents.',
    tools,
    openApiSpec,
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
    console.log(`[company-domain-intel] Listening on http://${host}:${port}`);
    console.log(`  - MCP Endpoint : http://${host}:${port}/mcp`);
    console.log(`  - OpenAPI Spec : http://${host}:${port}/openapi.json`);
    console.log(`  - REST Single  : POST http://${host}:${port}/v1/analyze-domain`);
    console.log(`  - REST Batch   : POST http://${host}:${port}/v1/batch-analyze`);
  });
}

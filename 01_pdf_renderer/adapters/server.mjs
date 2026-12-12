import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderDocumentToPdf } from '../core/renderer.mjs';
import { createAgentServiceServer } from './gateway.mjs';

const FILES_TTL_MS = Number(process.env.PDF_TTL_MS || 30 * 60 * 1000); // 默认保留 30 分钟

export function createPdfServer(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
  const filesDir = path.join(dataDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });

  const fileIndex = new Map(); // fileId -> { filePath, filename, expiresAt }

  function cleanupExpiredFiles() {
    const now = Date.now();
    for (const [id, meta] of fileIndex.entries()) {
      if (now > meta.expiresAt) {
        fileIndex.delete(id);
        fs.rmSync(meta.filePath, { force: true });
      }
    }
  }

  function persistPdf(rendered, baseUrl, includeBase64 = false) {
    cleanupExpiredFiles();
    const filePath = path.join(filesDir, `${rendered.fileId}.pdf`);
    fs.writeFileSync(filePath, rendered.pdfBuffer);
    const expiresAt = Date.now() + FILES_TTL_MS;
    fileIndex.set(rendered.fileId, {
      filePath,
      filename: rendered.filename,
      expiresAt,
    });

    return {
      fileId: rendered.fileId,
      filename: rendered.filename,
      template: rendered.template,
      pdfUrl: `${baseUrl}/files/${rendered.fileId}`,
      expiresAt: new Date(expiresAt).toISOString(),
      sizeBytes: rendered.sizeBytes,
      pageCount: rendered.pageCount,
      renderMs: rendered.renderMs,
      engine: rendered.engine,
      invoiceSummary: rendered.invoiceSummary || undefined,
      pdfBase64: includeBase64 ? rendered.pdfBuffer.toString('base64') : undefined,
    };
  }

  const tools = [
    {
      name: 'render_pdf_from_markdown',
      restPath: '/v1/render-pdf',
      description:
        'Render clean Markdown or HTML into a print-ready commercial PDF document (supports Chinese & English, executive reports, modern resumes, formal contracts with signature blocks, tables, code blocks, watermarks). Returns a direct download URL and optional base64.',
      inputSchema: {
        type: 'object',
        properties: {
          template: {
            type: 'string',
            enum: ['report', 'resume', 'contract', 'invoice'],
            default: 'report',
            description: 'Document visual theme.',
          },
          title: { type: 'string', description: 'Document main title.' },
          subtitle: { type: 'string', description: 'Optional subtitle or tagline.' },
          author: { type: 'string', description: 'Author, department, or contact line.' },
          date: { type: 'string', description: 'Document date (YYYY-MM-DD).' },
          markdown: { type: 'string', description: 'Markdown body content (supports GFM tables, lists, code blocks, quotes).' },
          html: { type: 'string', description: 'Optional sanitized HTML body (used if markdown is omitted).' },
          accentColor: { type: 'string', description: 'Hex brand accent color, e.g. #1d4ed8.' },
          pageSize: { type: 'string', enum: ['A4', 'Letter'], default: 'A4' },
          landscape: { type: 'boolean', default: false },
          watermark: { type: 'string', description: 'Optional diagonal watermark text, e.g. DRAFT or CONFIDENTIAL.' },
          footerText: { type: 'string', description: 'Optional bottom footer text.' },
          filename: { type: 'string', description: 'Desired output PDF filename.' },
          includeBase64: { type: 'boolean', default: false, description: 'Include base64-encoded PDF bytes in JSON response.' },
        },
        required: ['markdown'],
      },
      async execute(args, { baseUrl }) {
        const rendered = await renderDocumentToPdf(args);
        return persistPdf(rendered, baseUrl, Boolean(args.includeBase64));
      },
    },
    {
      name: 'render_commercial_invoice_pdf',
      restPath: '/v1/render-invoice',
      description:
        'Generate an accurately calculated commercial invoice or price quote PDF from structured JSON. Automatically computes line totals, subtotal, discount, tax, and grand total without LLM arithmetic errors. Supports USD/CNY/EUR/GBP/HKD/JPY and Chinese/English labels.',
      inputSchema: {
        type: 'object',
        properties: {
          invoiceNumber: { type: 'string', description: 'Invoice or quote number, e.g. INV-2026-001.' },
          documentType: { type: 'string', description: 'Header badge text, e.g. COMMERCIAL INVOICE or 商业报价单.' },
          currency: { type: 'string', default: 'USD', description: 'ISO currency code: USD, CNY, EUR, GBP, HKD, JPY.' },
          issueDate: { type: 'string', description: 'Issue date YYYY-MM-DD.' },
          dueDate: { type: 'string', description: 'Due date YYYY-MM-DD.' },
          seller: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              address: { type: 'string' },
              email: { type: 'string' },
              taxId: { type: 'string' },
            },
          },
          buyer: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              company: { type: 'string' },
              address: { type: 'string' },
              email: { type: 'string' },
            },
          },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                quantity: { type: 'number' },
                unitPrice: { type: 'number' },
                discount: { type: 'number', description: 'Optional per-line fixed discount amount.' },
                discountRate: { type: 'number', description: 'Optional per-line discount ratio (e.g. 0.1 for 10% off).' },
              },
              required: ['name', 'quantity', 'unitPrice'],
            },
          },
          discount: { type: 'number', default: 0, description: 'Optional order-level fixed discount amount.' },
          discountRate: { type: 'number', default: 0, description: 'Optional order-level discount ratio (e.g. 0.05 for 5% off).' },
          taxRate: { type: 'number', default: 0, description: 'Decimal tax rate, e.g. 0.06 for 6%.' },
          locale: { type: 'string', enum: ['bilingual', 'en', 'zh'], default: 'bilingual', description: 'Label language mode.' },
          paymentInstructions: { type: 'string' },
          notes: { type: 'string' },
          footerText: { type: 'string', description: 'Optional custom footer label on every page.' },
          accentColor: { type: 'string' },
          pageSize: { type: 'string', enum: ['A4', 'Letter'], default: 'A4' },
          includeBase64: { type: 'boolean', default: false },
        },
        required: ['items'],
      },
      async execute(args, { baseUrl }) {
        const footerLabel =
          args.footerText ||
          (args.invoiceNumber
            ? `${args.invoiceNumber}${args.seller?.name ? ` · ${args.seller.name}` : ''}`
            : args.seller?.name || 'Agent PDF Studio');
        const rendered = await renderDocumentToPdf({
          template: 'invoice',
          title: args.invoiceNumber || 'Commercial Invoice',
          accentColor: args.accentColor,
          pageSize: args.pageSize,
          footerLabel,
          filename: args.filename || args.invoiceNumber || 'invoice',
          invoiceData: args,
        });
        return persistPdf(rendered, baseUrl, Boolean(args.includeBase64));
      },
    },
  ];

  const openApiSpec = (baseUrl) => ({
    openapi: '3.1.0',
    info: {
      title: 'Agent PDF Studio API (商用 PDF 渲染引擎)',
      version: '1.0.0',
      description:
        'Commercial Markdown/JSON-to-PDF rendering API & MCP server built for AI agents (Claude, Cursor, Coze, Dify, n8n). Supports Chinese & English reports, auto-calculated invoices, resumes, and contracts.',
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer' },
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
    },
    paths: {
      '/v1/render-pdf': {
        post: {
          operationId: 'renderPdfFromMarkdown',
          summary: 'Render Markdown or HTML to Commercial PDF (Markdown 转商用 PDF)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: tools[0].inputSchema } },
          },
          responses: {
            200: { description: 'PDF generated successfully with download URL.' },
          },
        },
      },
      '/v1/render-invoice': {
        post: {
          operationId: 'renderCommercialInvoicePdf',
          summary: 'Generate Auto-Calculated Invoice / Quote PDF (生成自动算账报价单/发票 PDF)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: tools[1].inputSchema } },
          },
          responses: {
            200: { description: 'Invoice PDF generated with exact calculated totals.' },
          },
        },
      },
    },
  });

  const customRoutes = [
    {
      method: 'GET',
      match: (pathname) => pathname.startsWith('/files/'),
      handler: async (req, res, { pathname }) => {
        cleanupExpiredFiles();
        const fileId = pathname.slice('/files/'.length).replace(/\.pdf$/i, '');
        const meta = fileIndex.get(fileId);
        if (!meta || !fs.existsSync(meta.filePath)) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'FILE_NOT_FOUND', message: 'PDF expired or not found.' }));
          return;
        }
        const buf = fs.readFileSync(meta.filePath);
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': buf.length,
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
          'Cache-Control': 'private, max-age=600',
        });
        res.end(buf);
      },
    },
  ];

  const { server, keyStore, creem } = createAgentServiceServer({
    serviceName: 'agent-pdf-studio',
    serviceVersion: '1.0.0',
    description: 'Commercial Markdown/JSON to PDF rendering service for AI Agents (supports reports, invoices, resumes, contracts in English & Chinese).',
    tools,
    openApiSpec,
    customRoutes,
    keyStoreOptions: { dataDir, ...(options.keyStoreOptions || {}) },
    creemOptions: options.creemOptions || {},
    keyPrefix: 'pdfk',
  });

  const timer = setInterval(cleanupExpiredFiles, 5 * 60 * 1000);
  timer.unref?.();

  return { server, keyStore, creem, filesDir };
}

// 作为主入口直接启动（使用 pathToFileURL 兼容 Linux Docker 与 Windows）
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 3101);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createPdfServer();
  server.listen(port, host, () => {
    console.log(`[agent-pdf-studio] Listening on http://${host}:${port}`);
    console.log(`  - MCP Endpoint : http://${host}:${port}/mcp`);
    console.log(`  - OpenAPI Spec : http://${host}:${port}/openapi.json`);
    console.log(`  - REST Render  : POST http://${host}:${port}/v1/render-pdf`);
    console.log(`  - REST Invoice : POST http://${host}:${port}/v1/render-invoice`);
  });
}

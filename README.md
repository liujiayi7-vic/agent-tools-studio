# Agent Tools Studio — Production MCP & OpenAPI Micro-Services for AI Agents

Two hardened, zero-maintenance **Model Context Protocol (Streamable HTTP MCP)** + **OpenAPI 3.1 REST** services built specifically for **Claude Desktop, Cursor, n8n, Dify, Coze (扣子), ModelScope MCP (魔搭), and autonomous AI Agents**.

Every service offers **10 free calls/day per IP** out of the box, with instant self-serve API Key upgrades powered by **Creem** (`checkout.completed` + `subscription.paid` webhooks + Creem License Key validation).

---

## Live Hosted Services (4 Production MCP Endpoints Ready to Connect Now)

| Service | Remote MCP Endpoint (`Streamable HTTP`) | OpenAPI 3.0 Spec | Self-Serve Pricing / API Key |
| --- | --- | --- | --- |
| **Agent PDF Studio** (`01_pdf_renderer`) | `https://agent-pdf-studio.onrender.com/mcp` | `https://agent-pdf-studio.onrender.com/openapi.json` | `https://agent-pdf-studio.onrender.com/pricing` |
| **Company Domain Intel Radar** (`03_domain_intel`) | `https://company-domain-intel.onrender.com/mcp` | `https://company-domain-intel.onrender.com/openapi.json` | `https://company-domain-intel.onrender.com/pricing` |
| **Web-to-Markdown AI Reader** (`03_domain_intel`) | `https://company-domain-intel.onrender.com/mcp/web-reader` | `https://company-domain-intel.onrender.com/openapi/web-reader.json` | `https://company-domain-intel.onrender.com/pricing` |
| **Website GEO & AI-Readiness Auditor** (`03_domain_intel`) | `https://company-domain-intel.onrender.com/mcp/geo-audit` | `https://company-domain-intel.onrender.com/openapi/geo-audit.json` | `https://company-domain-intel.onrender.com/pricing` |

---

## 1. Agent PDF Studio (`agent-pdf-studio`)
Convert raw LLM Markdown or structured invoice JSON into **print-ready commercial PDFs** with full English & Chinese (CJK) typography:
- **Tools**:
  - `render_pdf_from_markdown` (`POST /v1/render-pdf`): 4 built-in themes (`report`, `resume`, `contract` with dual-party signature blocks, `invoice`), tables, code blocks, watermarks, direct `pdfUrl` download link + optional `pdfBase64`.
  - `render_commercial_invoice_pdf` (`POST /v1/render-invoice`): Deterministic line-item subtotal, discount, tax, and grand total math — eliminates LLM arithmetic errors.
- **Hardened**: XSS-escaped Markdown, headless Chromium external network & JS disabled to prevent SSRF.

## 2. Company Domain Intel & Tech-Stack Radar (`company-domain-intel`)
Fast B2B company website enrichment built for **AI SDRs, lead qualification, and competitor monitoring**:
- **Tools**:
  - `analyze_company_domain` (`POST /v1/analyze-domain`): 65+ global & China tech-stack fingerprints (Shopify, Stripe, HubSpot, Next.js, Cloudflare, Aliyun, WeCom, etc.), commercial signals (`/pricing`, `/careers`, `/docs`, `/llms.txt`, `robots.txt` AI bot rules), MX/SPF/DMARC email stack, public contact emails, social links, China ICP filing, and `0–100` commercial maturity score.
  - `batch_analyze_domains` (`POST /v1/batch-analyze`): Analyze up to 20 domains concurrently — failed/unreachable domains are **never billed**.
- **Hardened**: Strict DNS + redirect SSRF blocking against loopback, private RFC1918 ranges, and cloud metadata IPs.

---

## Quick Connect (Claude Desktop / Cursor / MCP Clients)

Add to your MCP config (works immediately with 10 free daily calls; add `"X-API-Key"` header after upgrading):

```json
{
  "mcpServers": {
    "agent-pdf-studio": {
      "url": "https://agent-pdf-studio.onrender.com/mcp"
    },
    "company-domain-intel": {
      "url": "https://company-domain-intel.onrender.com/mcp"
    }
  }
}
```

## Quick Connect (Coze 扣子 / Dify / n8n / OpenAPI)

- Import OpenAPI Spec URL directly:
  - PDF Studio: `https://agent-pdf-studio.onrender.com/openapi.json`
  - Domain Intel: `https://company-domain-intel.onrender.com/openapi.json`
- Auth header (for paid quota): `X-API-Key: <your-key>` (or `Authorization: Bearer <your-key>`).

---

## Self-Hosting & Deployment Included

- **Render Blueprint**: [render.yaml](./render.yaml) (`Dockerfile.render`)
- **Domestic China Docker Compose**: [docker-compose.china.yml](./docker-compose.china.yml) (`Dockerfile.china`)
- **Apify Store Pay-Per-Event Adapters**: `01_pdf_renderer/adapters/apify_main.mjs` & `03_domain_intel/adapters/apify_main.mjs`
- **Local Automated Tests**:
  ```bash
  node 01_pdf_renderer/test/run_test.mjs
  node 03_domain_intel/test/run_test.mjs
  ```

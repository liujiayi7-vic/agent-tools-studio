# Agent Tools Studio — Production MCP & OpenAPI Micro-Services for AI Agents

[![Glama MCP Servers](https://img.shields.io/badge/Glama-MCP%20Servers-6366f1)](https://glama.ai/mcp/servers)
[![Agent PDF Studio MCP connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/agent-pdf-studio/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/agent-pdf-studio)
[![Company Domain Intel MCP connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/company-domain-intel/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/company-domain-intel)
[![Web-to-Markdown AI Reader MCP connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/web-to-markdown-reader/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/web-to-markdown-reader)
[![Website GEO & AI-Readiness Auditor MCP connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/website-geo-auditor/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/website-geo-auditor)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-liujiayi7-vic-agent-tools-studio-f92b608f/badge.svg)](https://www.tensorblock.co/mcp/servers/github-liujiayi7-vic-agent-tools-studio-f92b608f)


Hardened, zero-maintenance **Model Context Protocol (Streamable HTTP MCP)** + **OpenAPI 3.1 REST** services built specifically for **Claude Desktop, Cursor, n8n, Dify, Coze (扣子), ModelScope MCP (魔搭), and autonomous AI Agents**.

Every service offers **10 free calls/day per IP** out of the box, with instant self-serve API Key upgrades powered by **Creem** (`checkout.completed` + `subscription.paid` webhooks + Creem License Key validation).

---

## Live Hosted Services (4 Production MCP Endpoints Ready to Connect Now)

| Service | Remote MCP Endpoint (`Streamable HTTP`) | OpenAPI 3.0 Spec | Self-Serve Pricing / API Key | Glama Connector & Directories |
| --- | --- | --- | --- | --- |
| **Agent PDF Studio** (`01_pdf_renderer`) | `https://agent-pdf-studio.onrender.com/mcp` | `https://agent-pdf-studio.onrender.com/openapi.json` | `https://agent-pdf-studio.onrender.com/pricing` | [Glama Connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/agent-pdf-studio) · [魔搭 ModelScope](https://www.modelscope.cn/mcp/servers/liujiayi7vic/agent-pdf-studio) |
| **Company Domain Intel Radar** (`03_domain_intel`) | `https://company-domain-intel.onrender.com/mcp` | `https://company-domain-intel.onrender.com/openapi.json` | `https://company-domain-intel.onrender.com/pricing` | [Glama Connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/company-domain-intel) · [魔搭 ModelScope](https://www.modelscope.cn/mcp/servers/liujiayi7vic/company-domain-intel) |
| **Web-to-Markdown AI Reader** (`03_domain_intel`) | `https://company-domain-intel.onrender.com/mcp/web-reader` | `https://company-domain-intel.onrender.com/openapi/web-reader.json` | `https://company-domain-intel.onrender.com/pricing` | [Glama Connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/web-to-markdown-reader) |
| **Website GEO & AI-Readiness Auditor** (`03_domain_intel`) | `https://company-domain-intel.onrender.com/mcp/geo-audit` | `https://company-domain-intel.onrender.com/openapi/geo-audit.json` | `https://company-domain-intel.onrender.com/pricing` | [Glama Connector](https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/website-geo-auditor) |

---

## Glama MCP Server Listings & Online Testing

Listed on [Glama MCP Servers](https://glama.ai/mcp/servers). Before installing or self-hosting, you can browse each server's tools, check its quality score, and test the remote endpoint online using [MCP Inspector](https://glama.ai/mcp/inspector):

- **Agent PDF Studio**: https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/agent-pdf-studio
- **Company Domain Intel Radar**: https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/company-domain-intel
- **Web-to-Markdown AI Reader**: https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/web-to-markdown-reader
- **Website GEO & AI-Readiness Auditor**: https://glama.ai/mcp/connectors/io.github.liujiayi7-vic/website-geo-auditor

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

## 3. Web-to-Markdown AI Reader (`web-to-markdown-reader`)
Convert public web pages into clean, token-efficient Markdown and structured JSON tables for LLMs, RAG pipelines, Coze, and Dify (`POST /v1/web-to-markdown`, `POST /v1/batch-web-to-markdown`).

## 4. Website GEO & AI-Readiness Auditor (`website-geo-auditor`)
Audit `robots.txt` AI crawler rules (`GPTBot`, `ClaudeBot`, `PerplexityBot`), `llms.txt`, JSON-LD structured data, and output a `0–100` GEO AI-readiness score (`POST /v1/geo-audit`, `POST /v1/batch-geo-audit`).

---

## ModelScope MCP (魔搭广场) & Coze (扣子) Bots

- **ModelScope MCP Marketplace (魔搭广场)**:
  - Agent PDF Studio: https://www.modelscope.cn/mcp/servers/liujiayi7vic/agent-pdf-studio
  - Company Domain Intel: https://www.modelscope.cn/mcp/servers/liujiayi7vic/company-domain-intel
  - Marketplace Index: https://www.modelscope.cn/mcp
- **Coze (扣子) Ready-to-Use AI Bots**:
  - Bot 1 (`7716844481869824015`): https://www.coze.cn/store/agent/7716844481869824015
  - Bot 2 (`7716848249932070927`): https://www.coze.cn/store/agent/7716848249932070927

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
    },
    "web-to-markdown-reader": {
      "url": "https://company-domain-intel.onrender.com/mcp/web-reader"
    },
    "website-geo-auditor": {
      "url": "https://company-domain-intel.onrender.com/mcp/geo-audit"
    }
  }
}
```

## Quick Connect (Coze 扣子 / Dify / n8n / OpenAPI)

- Import OpenAPI Spec URL directly:
  - PDF Studio: `https://agent-pdf-studio.onrender.com/openapi.json`
  - Domain Intel: `https://company-domain-intel.onrender.com/openapi.json`
  - Web-to-Markdown AI Reader: `https://company-domain-intel.onrender.com/openapi/web-reader.json`
  - Website GEO & AI-Readiness Auditor: `https://company-domain-intel.onrender.com/openapi/geo-audit.json`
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

# Apify Store 上架英文文案（直接复制粘贴到 Apify Console → Publication → README）

---

## Agent PDF Studio — Markdown & JSON to Commercial PDF (MCP Ready)

Turn raw LLM Markdown or structured invoice JSON into **print-ready commercial PDF documents** in one tool call. Designed specifically for **AI Agents (Claude, Cursor, OpenAI Agents), n8n, Make, and Dify workflows**.

### Why AI Agents Use This Tool
Large language models excel at writing reports, contracts, resumes, and quotes—but they cannot output cleanly formatted PDFs and often make arithmetic mistakes on multi-line invoices. **Agent PDF Studio** solves both in a single call:

- **4 Commercial Themes Built In**:
  - `report`: Executive business/research report with cover accent bar, styled tables, callouts, and code blocks.
  - `invoice`: Commercial invoice / price quote from structured JSON with **exact automated math** (line totals, subtotal, discount, tax, grand total — zero LLM calculation errors).
  - `resume`: Clean modern resume layout.
  - `contract`: Formal agreement / memo with serif typography and dual-party signature blocks.
- **Full CJK + Latin Typography**: Pre-installed Noto Sans CJK fonts render English, Chinese, Japanese, and Korean with zero missing-glyph boxes.
- **Instant Public Download URL**: Each PDF is saved to Apify Key-Value Store and returned as a direct `pdfUrl` (plus optional `pdfBase64` for downstream APIs).
- **Hardened & Deterministic**: External network requests and scripts are blocked inside headless Chrome; zero third-party site breakage.
- **Pay Only for Success**: Charged per successfully generated PDF via Pay-Per-Event (`pdf-rendered`).

### Quick Example — Markdown Executive Report
```json
{
  "template": "report",
  "title": "Q4 SaaS Market Intelligence",
  "subtitle": "Prepared by Automated Research Agent",
  "author": "Growth Ops Team",
  "markdown": "## Key Findings\n\n- Enterprise adoption grew **42% YoY**.\n\n| Segment | ARR | Growth |\n| --- | --- | --- |\n| Mid-Market | $1.2M | +38% |\n| Enterprise | $3.8M | +51% |"
}
```

### Quick Example — Auto-Calculated Invoice PDF
```json
{
  "template": "invoice",
  "invoiceData": {
    "invoiceNumber": "INV-2026-088",
    "currency": "USD",
    "taxRate": 0.08,
    "seller": { "name": "Acme AI Studio", "email": "billing@acme.ai" },
    "buyer": { "name": "Jane Doe", "company": "Northstar Labs" },
    "items": [
      { "name": "AI Workflow Integration", "quantity": 1, "unitPrice": 1500 },
      { "name": "Monthly Hosting & Monitoring", "quantity": 3, "unitPrice": 120 }
    ]
  }
}
```

### Works Seamlessly via MCP
Connect Apify MCP Server (`apify/apify-mcp-server`) to Claude Desktop, Cursor, or any MCP client, and simply ask:
> *"Convert this competitive analysis into a clean executive PDF report with blue accents and give me the download link."*

---

# 冷启动引流英文帖模板（可发到 Reddit r/n8n、r/AI_Agents、n8n 社区）

**Title:** Built a zero-maintenance Markdown & JSON-to-PDF Apify Actor/MCP tool for AI Agents (with exact invoice math + CJK support)

**Body:**
When building n8n / Claude MCP workflows that generate client reports or price quotes, I kept running into two annoying problems:
1. LLMs write great Markdown, but turning it into a clean client-ready PDF usually means wrestling with broken HTML templates or self-hosting Puppeteer.
2. Letting LLMs calculate multi-line invoice totals directly occasionally produces math hallucinations.

So I packaged a tiny, self-contained **Agent PDF Studio** on Apify Store (accessible via REST or Apify MCP):
- 4 built-in themes: `report`, `invoice`, `resume`, `contract` (with signature lines)
- Automatic deterministic invoice math (subtotal, discount, tax, total)
- Full English + CJK font support
- Returns a direct `pdfUrl` (or optional base64) and only bills per successfully rendered PDF (~$0.015/doc).

Link: `[放你的 Apify Actor 链接]`
Happy to add more templates if anyone building automation workflows needs a specific document format!

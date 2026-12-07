# Apify Store 上架英文文案（直接复制粘贴到 Apify Console → Publication → README）

---

## Company Domain Intel & Tech-Stack Radar (AI SDR & Lead Enrichment)

Enrich any list of company websites into **clean, AI-ready B2B intelligence JSON** in seconds. Built for **AI SDR agents, automated lead qualification (n8n / Make / Clay / Dify), and competitor monitoring**.

### What You Get Per Domain
- **65+ Tech-Stack Fingerprints** (Global + China): Ecommerce (Shopify, WooCommerce, Youzan), Frameworks (Next.js, Webflow, Framer), Payments (Stripe, Paddle, PayPal, Alipay), CRM/Support (HubSpot, Salesforce, Intercom, Zendesk, Crisp, WeCom), Analytics/Ads (GA4, Meta Pixel, LinkedIn Insight, PostHog, Mixpanel), Cloud/CDN (Cloudflare, Vercel, AWS, Aliyun, Tencent Cloud), plus hidden SaaS DNS TXT verification signals (OpenAI, Notion, Slack, Atlassian, Google Workspace).
- **Commercial & Growth Signals**:
  - `hasPricingPage` + direct `pricingUrl`
  - `hasCareersPage` + direct `careersUrl` (active hiring signal)
  - `hasDeveloperDocs` + `docsUrl`, `hasCustomerPortalOrLogin`
  - `hasLlmsTxt` + `robots.txt` AI crawler policy (`GPTBot`, `ClaudeBot`, `PerplexityBot`, etc.)
- **Email Infrastructure & Security Hygiene**: MX records, enterprise email provider (Google Workspace, Microsoft 365, Tencent/Aliyun/Feishu Mail, Zoho), transactional email stack via SPF (SendGrid, Resend, Postmark, AWS SES, Mailgun), and SPF/DMARC status.
- **Public Contacts & Compliance**: Deduplicated public emails (auto-probing homepage & contact page), LinkedIn/X/GitHub/YouTube/Instagram/Zhihu links, and China ICP filing numbers when present.
- **Commercial Maturity Score (`0–100`)**: Instant lead-scoring tier (`high_commercial_maturity`, `active_commercial`, `early_or_static`) so AI agents can prioritize high-value prospects immediately.

### Quick Input Example
```json
{
  "domains": ["stripe.com", "linear.app", "shopify.com"],
  "probeSubpages": true,
  "concurrency": 5
}
```

### Pay-Per-Event Fairness
You are **only charged when a domain is successfully analyzed** (`domain-analyzed`). Unreachable or invalid domains are logged with `status: "error"` and never charged.

### Use Directly From AI Agents (MCP)
Works out of the box with `apify/apify-mcp-server` in Claude, Cursor, or n8n:
> *"Check these 15 prospect domains, find which ones use Shopify + Klaviyo and have an active pricing page, and sort them by commercial maturity score."*

---

# 冷启动引流英文帖模板（可发到 Reddit r/n8n、r/coldemail、r/AI_Agents）

**Title:** Fast B2B Domain Tech-Stack + Commercial Signals Enricher for n8n / AI SDR Agents (~$0.01/domain)

**Body:**
If you're running automated lead qualification in n8n, Clay, or an AI SDR workflow, pulling basic company signals (tech stack, pricing page, hiring page, email stack, public contacts) across multiple APIs gets expensive fast.

I built a lightweight **Company Domain Intel & Tech-Stack Radar** on Apify Store (also callable directly over MCP):
- Detects 65+ tech fingerprints from HTML, headers, and DNS TXT verification records (Stripe, Shopify, HubSpot, Intercom, PostHog, Notion/Slack/OpenAI DNS verification, etc.)
- Probes commercial signals: `/pricing`, `/careers`, `/docs`, `/llms.txt`, and AI bot `robots.txt` rules
- Extracts MX email provider (Google Workspace / M365 / etc.), SPF transactional mailers (SendGrid, Resend, SES), DMARC status, public emails, and socials
- Outputs a `0-100` commercial maturity score per domain
- Pay-per-event (~$0.01 per succeeded domain; failed/unreachable sites aren't charged).

Link: `[放你的 Apify Actor 链接]`
Let me know what extra tech fingerprints or B2B signals would make this even more useful for your lead enrichment flows!

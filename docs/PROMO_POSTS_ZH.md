# 国内中文引流实战帖合集（掘金 / 知乎 / V2EX / 小红书，直接复制发即可）

---

## 一、掘金 / 知乎 / CSDN（技术实战向，最适合吸引 MCP / 扣子 / Dify 开发者）

**标题参考（任选其一）：**
- 做了两个免费可直连的远程 MCP 服务：Markdown/报价单转商用 PDF + 企业官网技术栈背调（支持 Cursor / Claude / 魔搭 / 扣子）
- 解决 AI 工作流最后两块短板：我把「商用 PDF 渲染」和「企业域名背调」做成了免部署远程 MCP 工具

**正文：**

平时用 Claude、Cursor、Dify 或扣子（Coze）搭自动化工作流时，经常卡在两个很具体的环节：

1. **大模型写报告、写报价单很强，但吐不出排版好看的商用 PDF**——更烦的是，多行明细报价单直接让大模型算小计和税费，偶尔会出现算术幻觉。
2. **做 AI 拓客（AI SDR）或竞品调研时，经常需要批量查一批公司官网**——对方用的是 Shopify、Stripe、HubSpot 还是有赞/企业微信？有没有定价页和招聘页？企业邮箱是 Google Workspace 还是腾讯企业邮？有没有国内 ICP 备案？

干脆把这两个高频刚需打包成了两个**开箱即用的远程 MCP（Streamable HTTP）+ OpenAPI 3.1 服务**，已经上线公网，不需要自己装 Puppeteer 或写爬虫，直接配地址就能用（**默认每 IP 每天免费 10 次**）：

### 1. Agent PDF Studio（商用中英 PDF & 自动算账报价单渲染）
- **支持 4 套中英双语商务模板**：调研报告（`report`）、自动算账报价单/发票（`invoice`，服务端精确算小计/折扣/税费/总计，杜绝大模型算错账）、现代简历（`resume`）、带甲乙方签章栏的协议（`contract`）。
- **内置思源黑体**：中英文混排、GFM 表格、代码块、水印无乱码，直接返回可下载的 `pdfUrl`。
- **远程 MCP 地址**：`https://agent-pdf-studio.onrender.com/mcp`
- **魔搭 MCP 广场页**：`https://www.modelscope.cn/mcp/servers/liujiayi7vic/agent-pdf-studio`
- **OpenAPI（扣子 / Dify 一键导入）**：`https://agent-pdf-studio.onrender.com/openapi.json`

### 2. Company Domain Intel（企业官网技术栈与商业信号分析）
- **65+ 国内外技术栈指纹**：Shopify、WooCommerce、有赞、Next.js、Stripe、支付宝、HubSpot、Intercom、企业微信、GA4、百度统计、Cloudflare、阿里云/腾讯云，以及 DNS TXT 隐藏验证信号（OpenAI / Notion / Slack / Google Workspace 等）。
- **商业成熟度信号**：自动探测 `/pricing`、`/careers`、`/docs`、`llms.txt`、`robots.txt` AI 爬虫规则、MX/SPF/DMARC 企业邮箱栈、公开邮箱与国内 ICP 备案号，输出 `0–100` 商业成熟度评分。
- **支持单域名 + 最多 20 个域名并发批量背调**（分析失败的域名不扣额度）。
- **远程 MCP 地址**：`https://company-domain-intel.onrender.com/mcp`
- **魔搭 MCP 广场页**：`https://www.modelscope.cn/mcp/servers/liujiayi7vic/company-domain-intel`
- **OpenAPI（扣子 / Dify 一键导入）**：`https://company-domain-intel.onrender.com/openapi.json`

### 30 秒接入方式（Cursor / Claude Desktop / Cherry Studio）
直接把下面这段贴进你的 MCP 配置即可白嫖每天 10 次免费调用：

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

源码与完整文档（MIT 协议，也可自己 Docker 一键私有化部署）：
`https://github.com/liujiayi7-vic/agent-tools-studio`

欢迎做 Agent / 工作流的朋友试用，如果还缺哪些 PDF 模板或国内技术栈指纹，评论区留言我直接补上！

---

## 二、V2EX（发到「分享创造」节点，简洁克制、程序员最吃这一套）

**标题：** 做了两个免部署远程 MCP 工具：Markdown/JSON 转商用中英 PDF + 企业官网技术栈背调（已上官方 MCP Registry 与魔搭，每日免费 10 次）

**正文：**

分享两个刚上线的轻量远程 MCP（Streamable HTTP）+ OpenAPI 3.1 小服务，专门给 Claude / Cursor / n8n / Dify / 扣子工作流调用：

1. **Agent PDF Studio**：输入 Markdown 或报价单 JSON，直接输出排版好的中英商用 PDF 下载链接（内置报告/自动算账发票/简历/合同 4 套模板，防 LLM 算错账）。
   - MCP: `https://agent-pdf-studio.onrender.com/mcp`
   - 魔搭: `https://www.modelscope.cn/mcp/servers/liujiayi7vic/agent-pdf-studio`

2. **Company Domain Intel**：输入公司域名（支持最多 20 个并发），返回 65+ 国内外技术栈指纹、定价/招聘/文档/`llms.txt`/`robots.txt` 规则、MX/SPF/DMARC 邮箱架构、公开联系邮箱、国内 ICP 备案与 0–100 商业成熟度评分。
   - MCP: `https://company-domain-intel.onrender.com/mcp`
   - 魔搭: `https://www.modelscope.cn/mcp/servers/liujiayi7vic/company-domain-intel`

- 开源仓库（含 Docker 自托管配置）：`https://github.com/liujiayi7-vic/agent-tools-studio`
- 线上版每 IP 每天免费 10 次，无需注册直接连；需要高频批量调用可以在 `/pricing` 按需买点数包。

欢迎拍砖和提需求（比如还想识别哪些国内 SaaS 指纹或增加什么 PDF 模板）。

---

## 三、小红书（短平快实用向，配本地 `sample_report.pdf` 和 `sample_invoice.pdf` 截图！）

**标题：** 把 AI 干不好的两件小事做成免费工具了！一键出商用 PDF + 查公司技术栈

**正文：**

用 AI 写完调研报告、报价单、合同，最烦的就是复制去 Word 调半天格式，有时候 AI 还会把报价单总价算错……
还有做外贸/销售/调研的朋友，每次拿到几十个客户官网，挨个点进去看对方用什么建站、有没有招聘、找联系邮箱太费劲了！

我直接把这两个需求做成了 **免安装、AI 可直接调用的小工具**，已上架魔搭 MCP 广场和扣子：

✅ **工具 1：AI 商用 PDF 渲染器**
- 发一段 Markdown 或报价清单给 AI，3 秒吐出带表格、水印、页码的中英双语 PDF 下载链接
- 报价单自动精确算小计、折扣和税费，不怕 AI 算错账
- 配图就是它直接生成出来的实测效果（看图 1、图 2）

✅ **工具 2：企业官网一键背调器**
- 丢给 AI 一批公司域名，自动查出对方建站/支付/客服技术栈、有没有定价页和招聘页、企业邮箱服务商、公开邮箱和 ICP 备案号，直接打分排序

💡 每天免费送 10 次额度，支持 Cursor / Claude / Cherry Studio / 魔搭 / 扣子 / Dify 接入，具体配置方法我都整理好了，需要的朋友直接看主页/评论区拿地址～

**标签：** `#AI工具` `#MCP` `#扣子Coze` `#AI自动化` `#效率神器` `#独立开发` `#Dify`

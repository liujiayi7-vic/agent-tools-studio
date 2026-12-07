# Agent Tools Studio — Creem 全自动收款（免 PayPal）+ 国内外上架总手册

本目录包含两套专门给其他 AI / Agent 调用、上线后极低维护的独立微工具，**已原生内置 Creem (`creem.io`) 全自动收款、签名 Webhook 校验、付款后 3 秒自动发 API Key 以及按月订阅自动续充**——**无需 PayPal、无需企业营业执照、无需人工发卡**即可同时收海外美元和国内客户款项。

| 目录 | 工具名称 | AI 为什么会调用它 | 推荐 Creem 定价 |
| --- | --- | --- | --- |
| `01_pdf_renderer/` | **Agent PDF Studio**（商用 PDF 渲染引擎） | 大模型吐不出精美 PDF，也常算错报价单总价；内置报告 / 自动算账发票 / 简历 / 合同 4 套中英模板 | 500 次点数包：\$9；月付 3000 次：\$29/月 |
| `03_domain_intel/` | **Company Domain Intel Radar**（企业官网技术栈与商机背调） | AI 拓客（AI SDR）与竞品监控刚需：65+ 国内外技术栈、定价/招聘/文档/AI 爬虫规则、MX/SPF/DMARC 邮箱架构、公开联系方式、国内 ICP 备案、0–100 商业成熟度评分 | 1000 域名包：\$9；月付 5000 域名：\$29/月 |

---

## 全自动变现闭环是怎么跑的？（你几乎零操作）

1. **免费试用引流**：两套服务默认开启 `AUTH_MODE=freemium`，任何海外/国内 AI Agent 每天免费调用 10 次（零门槛跑通、容易被收录和推荐）。
2. **超额自动导流到 Creem**：额度用完后，接口自动返回 `429` 并附带你的自助购买页 `https://你的域名/pricing`。
3. **Creem 收款 + 秒发 Key**：买家点进 `/pricing` 选套餐 → 跳转 Creem 结账（全球信用卡 / Apple Pay / 支付宝等，全球税务由 Creem 处理）→ 付款完成瞬间 Creem 发送带 `creem-signature` 签名的 Webhook 到 `POST /webhooks/creem` → 你的服务自动验签、幂等生成（或续充）API Key → 买家跳转回 `/billing/success` **3 秒内直接看到自己的 API Key 和 MCP 配置代码**。
4. **月度订阅自动续充**：如果是按月订阅商品，以后每月扣款成功 Creem 会推送 `subscription.paid`，系统自动给该买家**同一个 API Key** 续加点数，不用换 Key、不用你管。

---

## 第一步：在 Creem 后台配置（约 5 分钟）

登录 `https://creem.io` 后台：
1. **建商品（Products）**：
   - 给工具一建 1 个一次性点数包（如 `Agent PDF Studio - 500 Calls`，\$9），记下 `product_id`（形如 `prod_xxx`）。
   - 给工具三建 1 个一次性点数包（如 `Company Domain Intel - 1000 Domains`，\$9），记下 `product_id`。
   - （可选）再各自建 1 个按月订阅商品，配合 `CREEM_PRODUCTS_JSON` 同时展示多档套餐。
2. **拿 API Key（Developers → API Keys）**：复制 `CREEM_API_KEY`（测试期用 Test Mode Key + `CREEM_TEST_MODE=true`，正式上线换 Live Key）。
3. **配 Webhook（Developers → Webhooks）**：
   - 工具一 Webhook URL：`https://pdf.你的域名/webhooks/creem`
   - 工具三 Webhook URL：`https://intel.你的域名/webhooks/creem`
   - 勾选事件：**`checkout.completed`** 和 **`subscription.paid`**
   - 复制各自的 `Signing Secret` 填进 `CREEM_WEBHOOK_SECRET`。

---

## 第二步：一键部署上线（海外 + 国内通用，1 台小服务器搞定）

买一台任意带公网 IP 的便宜云服务器（海外如 Hetzner / Vultr / Railway / Fly.io；或国内阿里云/腾讯云轻量云，装 Docker + 绑定域名并开 HTTPS）：

1. 把 `agent_tools_studio/` 上传到服务器。
2. 打开 [docker-compose.china.yml](file:///c:/Users/刘加一/Desktop/股票回测项目/agent_tools_studio/docker-compose.china.yml)，填入你的：
   - `PUBLIC_BASE_URL`（例如 `https://pdf.your-domain.com` 和 `https://intel.your-domain.com`）
   - `CREEM_API_KEY`、`CREEM_WEBHOOK_SECRET`、`CREEM_PRODUCT_ID`
   - `ADMIN_TOKEN`（自己随便设个强随机密码）
3. 一键启动两套服务：
   ```bash
   docker compose -f docker-compose.china.yml up -d --build
   ```
4. 浏览器打开 `https://pdf.your-domain.com/pricing` 和 `https://intel.your-domain.com/pricing`，看到购买页且 `GET /health` 返回 `"creemConfigured": true` 即上线成功！

---

## 第三步：把两套工具铺到国内外 AI 发现渠道（全都免 PayPal）

上线后，把你的 `/mcp` 和 `/openapi.json` 地址免费提交到各大 AI 工具目录，让其他 AI 自动发现调用：

### 1. 海外 AI / MCP 分发渠道（收 Creem 美元）
- **Smithery (`smithery.ai`)** / **Glama (`glama.ai/mcp`)** / **mcp.so**：提交你的远程 Streamable HTTP MCP 地址（`https://pdf.你的域名/mcp`、`https://intel.你的域名/mcp`）。
- **n8n 社区 / Reddit (`r/n8n`, `r/AI_Agents`, `r/coldemail`)**：直接复制现成英文贴发布，附带 `/pricing` 与免费 10 次/天额度（见 `01_pdf_renderer/docs/APIFY_LISTING_EN.md` 与 `03_domain_intel/docs/APIFY_LISTING_EN.md`）。
- **RapidAPI（可选）**：若后续再挂 RapidAPI，可单开实例把环境变量改成 `AUTH_MODE=rapidapi` + `RAPIDAPI_PROXY_SECRET`。
- **Apify Store（已预留代码）**：两个工具的 `.actor/` 与 `adapters/apify_main.mjs` 均已保留；Apify 暂不支持 Creem 提现（仅支持 PayPal / Wise / 满 \$100 银行电汇），如将来需要多一条海外流量入口，随时执行 `apify push` 即可上架。

### 2. 国内 AI / MCP 分发渠道（同一套服务直接复接）
- **魔搭 ModelScope MCP 广场 (`modelscope.cn/mcp`)**：提交远程 MCP 地址 `/mcp`，免费体验 10 次/天，用超自动提示去 `/pricing` 经 Creem 买 Key。
- **扣子（Coze.cn）/ Dify / 阿里云百炼 / FastGPT**：新建自定义插件 → 选择 **OpenAPI JSON 导入** → 填入 `https://你的域名/openapi.json` → Header 鉴权填 `X-API-Key`。
- **手动发卡兜底（如需兼顾闲鱼/微信直收）**：随时运行 `node manage_keys.mjs create pdf "客户备注" 500` 秒生成 Key。

---

## 第四步：本地完整验收（含 Creem 签名 Webhook 与秒发 Key 仿真）

```powershell
node agent_tools_studio\01_pdf_renderer\test\run_test.mjs
node agent_tools_studio\03_domain_intel\test\run_test.mjs
```

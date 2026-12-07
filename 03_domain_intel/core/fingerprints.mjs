/**
 * 65+ 国内外主流网站技术栈、支付、CRM/客服、统计分析、云与企业邮箱指纹库
 * 全部基于公开 HTML/Header/DNS 特征识别，零外部付费依赖、极低维护成本
 */

export const TECH_FINGERPRINTS = [
  // === 建站 / 电商 / CMS ===
  { name: 'Shopify', category: 'ecommerce', html: [/cdn\.shopify\.com/i, /Shopify\.theme/i, /shopify-section/i], headers: { 'x-shopid': /.+/ } },
  { name: 'WooCommerce', category: 'ecommerce', html: [/wp-content\/plugins\/woocommerce/i, /woocommerce-js/i, /wc-blocks/i] },
  { name: 'Magento', category: 'ecommerce', html: [/Mage\.Cookies/i, /\/static\/version\d+\/frontend\//i, /Magento_Ui/i] },
  { name: 'BigCommerce', category: 'ecommerce', html: [/bigcommerce\.com/i, /stencil-utils/i] },
  { name: '有赞 (Youzan)', category: 'ecommerce', html: [/youzan\.com/i, /yzcdn\.cn/i] },
  { name: '微盟 (Weimob)', category: 'ecommerce', html: [/weimob\.com/i, /weimobwmc/i] },
  { name: 'WordPress', category: 'cms', html: [/\/wp-content\//i, /\/wp-includes\//i, /name=["']generator["'][^>]*WordPress/i] },
  { name: 'Webflow', category: 'cms', html: [/website-files\.com/i, /data-wf-site=/i, /content=["']Webflow["']/i] },
  { name: 'Wix', category: 'cms', html: [/static\.wixstatic\.com/i, /X-Wix-/i], headers: { 'x-wix-request-id': /.+/ } },
  { name: 'Squarespace', category: 'cms', html: [/static1\.squarespace\.com/i, /Squarespace/i] },
  { name: 'Ghost', category: 'cms', html: [/name=["']generator["'][^>]*Ghost/i, /ghost-portal/i] },
  { name: 'Framer', category: 'cms', html: [/framerusercontent\.com/i, /name=["']generator["'][^>]*Framer/i] },
  { name: '凡科建站', category: 'cms', html: [/fkw\.com/i, /fai\.cn/i] },

  // === 前端框架 ===
  { name: 'Next.js', category: 'framework', html: [/__NEXT_DATA__/i, /\/_next\/static\//i], headers: { 'x-powered-by': /Next\.js/i } },
  { name: 'Nuxt', category: 'framework', html: [/__NUXT__/i, /\/_nuxt\//i] },
  { name: 'Astro', category: 'framework', html: [/astro-island/i, /name=["']generator["'][^>]*Astro/i] },
  { name: 'React', category: 'framework', html: [/data-reactroot/i, /react-dom/i] },
  { name: 'Vue.js', category: 'framework', html: [/data-v-[a-f0-9]{6,}/i, /vue\.runtime/i] },
  { name: 'Tailwind CSS', category: 'framework', html: [/tailwindcss/i, /class=["'][^"']*(?:sm:|md:|lg:)(?:flex|grid|px-|py-)/i] },

  // === 支付与订阅计费 ===
  { name: 'Stripe', category: 'payment', html: [/js\.stripe\.com/i, /checkout\.stripe\.com/i], txt: [/stripe-verification=/i] },
  { name: 'PayPal', category: 'payment', html: [/paypal\.com\/sdk\/js/i, /paypalobjects\.com/i] },
  { name: 'Paddle', category: 'payment', html: [/cdn\.paddle\.com/i, /paddle\.js/i] },
  { name: 'Lemon Squeezy', category: 'payment', html: [/lemonsqueezy\.com/i, /app\.lemonsqueezy/i] },
  { name: 'Chargebee', category: 'payment', html: [/js\.chargebee\.com/i] },
  { name: 'Adyen', category: 'payment', html: [/checkoutshopper.*\.adyen\.com/i] },
  { name: '支付宝 (Alipay)', category: 'payment', html: [/alipay\.com/i, /alipayobjects\.com/i] },
  { name: '微信支付 (WeChat Pay)', category: 'payment', html: [/pay\.weixin\.qq\.com/i, /wxpay/i] },

  // === CRM / 客服 / 营销自动化 ===
  { name: 'HubSpot', category: 'crm_marketing', html: [/js\.hs-scripts\.com/i, /hs-analytics\.net/i, /hubspot\.com/i], txt: [/hubspot-developer-verification/i] },
  { name: 'Salesforce', category: 'crm_marketing', html: [/force\.com/i, /salesforce\.com/i, /pardot\.com/i] },
  { name: 'Intercom', category: 'support_chat', html: [/widget\.intercom\.io/i, /intercomSettings/i] },
  { name: 'Zendesk', category: 'support_chat', html: [/static\.zdassets\.com/i, /zendesk\.com\/embeddable/i] },
  { name: 'Crisp', category: 'support_chat', html: [/client\.crisp\.chat/i] },
  { name: 'Drift', category: 'support_chat', html: [/js\.driftt\.com/i] },
  { name: 'Freshdesk', category: 'support_chat', html: [/widget\.freshworks\.com/i, /freshchat/i] },
  { name: 'Klaviyo', category: 'crm_marketing', html: [/static\.klaviyo\.com/i] },
  { name: 'Mailchimp', category: 'crm_marketing', html: [/chimpstatic\.com/i, /list-manage\.com/i] },
  { name: '美洽 (Meiqia)', category: 'support_chat', html: [/meiqia\.com/i] },
  { name: '智齿客服 (Sobot)', category: 'support_chat', html: [/sobot\.com/i] },
  { name: '网易七鱼', category: 'support_chat', html: [/qiyukf\.com/i] },
  { name: '企业微信 (WeCom)', category: 'crm_marketing', html: [/work\.weixin\.qq\.com/i] },

  // === 数据分析与广告追踪 ===
  { name: 'Google Analytics 4', category: 'analytics', html: [/googletagmanager\.com\/gtag\/js/i, /G-[A-Z0-9]{8,}/] },
  { name: 'Google Tag Manager', category: 'analytics', html: [/googletagmanager\.com\/gtm\.js/i, /GTM-[A-Z0-9]{5,}/] },
  { name: 'Meta Pixel', category: 'ads', html: [/connect\.facebook\.net\/.*\/fbevents\.js/i, /fbq\(['"]init['"]/i] },
  { name: 'LinkedIn Insight', category: 'ads', html: [/snap\.licdn\.com\/li\.lms-analytics/i] },
  { name: 'TikTok Pixel', category: 'ads', html: [/analytics\.tiktok\.com/i] },
  { name: 'PostHog', category: 'analytics', html: [/posthog\.com/i, /us\.i\.posthog\.com/i] },
  { name: 'Mixpanel', category: 'analytics', html: [/cdn\.mxpnl\.com/i, /mixpanel\.init/i] },
  { name: 'Segment', category: 'analytics', html: [/cdn\.segment\.com\/analytics\.js/i] },
  { name: 'Hotjar', category: 'analytics', html: [/static\.hotjar\.com/i] },
  { name: 'Microsoft Clarity', category: 'analytics', html: [/clarity\.ms\/tag\//i] },
  { name: '百度统计 (Baidu Tongji)', category: 'analytics', html: [/hm\.baidu\.com\/hm\.js/i] },
  { name: '神策数据 (Sensors Data)', category: 'analytics', html: [/sensorsdata/i] },
  { name: '友盟 (Umeng)', category: 'analytics', html: [/cnzz\.com/i, /umeng\.com/i] },

  // === 云 / CDN / 托管 ===
  { name: 'Cloudflare', category: 'cloud_cdn', headers: { server: /cloudflare/i, 'cf-ray': /.+/ } },
  { name: 'Vercel', category: 'cloud_cdn', headers: { server: /vercel/i, 'x-vercel-id': /.+/ } },
  { name: 'Netlify', category: 'cloud_cdn', headers: { server: /netlify/i, 'x-nf-request-id': /.+/ } },
  { name: 'AWS CloudFront', category: 'cloud_cdn', headers: { via: /cloudfront/i, 'x-amz-cf-id': /.+/ } },
  { name: 'Fastly', category: 'cloud_cdn', headers: { 'x-served-by': /cache-/i, via: /varnish/i } },
  { name: '阿里云 (Aliyun)', category: 'cloud_cdn', html: [/alicdn\.com/i, /aliyuncs\.com/i], headers: { server: /Tengine/i, 'eagleid': /.+/ } },
  { name: '腾讯云 (Tencent Cloud)', category: 'cloud_cdn', html: [/myqcloud\.com/i, /gtimg\.cn/i], headers: { 'x-nws-log-uuid': /.+/ } },
  { name: '华为云 (Huawei Cloud)', category: 'cloud_cdn', html: [/myhuaweicloud\.com/i] },

  // === 内部工具域名验证信号 (TXT 记录) ===
  { name: 'Google Workspace Verified', category: 'saas_verification', txt: [/google-site-verification=/i] },
  { name: 'Microsoft 365 Verified', category: 'saas_verification', txt: [/MS=ms\d+/i] },
  { name: 'OpenAI Org Verified', category: 'saas_verification', txt: [/openai-domain-verification=/i] },
  { name: 'Atlassian Verified', category: 'saas_verification', txt: [/atlassian-domain-verification=/i] },
  { name: 'Notion Verified', category: 'saas_verification', txt: [/notion-domain-verification=/i] },
  { name: 'Slack Verified', category: 'saas_verification', txt: [/slack-domain-verification=/i] },
  { name: 'Apple Business Verified', category: 'saas_verification', txt: [/apple-domain-verification=/i] },
  { name: '飞书 (Feishu/Lark)', category: 'saas_verification', txt: [/lark-verification=/i, /feishu/i] },
];

export const EMAIL_PROVIDERS = [
  { name: 'Google Workspace', mx: [/google\.com$/i, /googlemail\.com$/i] },
  { name: 'Microsoft 365', mx: [/protection\.outlook\.com$/i, /mail\.eo\.outlook\.com$/i] },
  { name: '腾讯企业邮箱 (Tencent Exmail)', mx: [/exmail\.qq\.com$/i, /qq\.com$/i] },
  { name: '阿里企业邮箱 (Aliyun Mail)', mx: [/mxhichina\.com$/i, /aliyun\.com$/i] },
  { name: '网易企业邮箱 (NetEase Mail)', mx: [/qiye\.163\.com$/i, /netease\.com$/i] },
  { name: '飞书邮箱 (Feishu Mail)', mx: [/feishu\.cn$/i, /larksuite\.com$/i] },
  { name: 'Zoho Mail', mx: [/zoho\.com$/i, /zoho\.eu$/i] },
  { name: 'Proton Mail', mx: [/protonmail\.ch$/i] },
  { name: 'Fastmail', mx: [/messagingengine\.com$/i] },
  { name: 'Cloudflare Email Routing', mx: [/mx\.cloudflare\.net$/i] },
];

export const TRANSACTIONAL_EMAIL_SPF = [
  { name: 'SendGrid', pattern: /sendgrid\.net/i },
  { name: 'Mailgun', pattern: /mailgun\.org/i },
  { name: 'Amazon SES', pattern: /amazonses\.com/i },
  { name: 'Postmark', pattern: /mtasv\.net/i },
  { name: 'Resend', pattern: /resend\.com/i },
  { name: 'HubSpot Mail', pattern: /hubspotemail\.net/i },
  { name: 'Mailchimp / Mandrill', pattern: /(?:mcsv\.net|mandrillapp\.com)/i },
  { name: 'Aliyun DirectMail', pattern: /dm\.aliyun\.com/i },
];

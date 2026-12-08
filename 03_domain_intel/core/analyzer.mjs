import dns from 'node:dns/promises';
import net from 'node:net';
import { TECH_FINGERPRINTS, EMAIL_PROVIDERS, TRANSACTIONAL_EMAIL_SPF } from './fingerprints.mjs';

const DEFAULT_UA = 'DomainIntelBot/1.0 (+https://apify.com; compatible; CompanyResearchAgent)';

/**
 * 严格 SSRF 防护：拦截所有回环、私网、链路本地、云元数据 IP
 */
export function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/i, '');

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // 云元数据 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / Reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local
    }
    return false;
  }
  return true;
}

export function normalizeTargetUrl(rawInput, { allowLocalhostForTest = false } = {}) {
  let raw = String(rawInput || '').trim();
  if (!raw) throw Object.assign(new Error('Domain or URL is required.'), { status: 400 });

  if (!/^https?:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw Object.assign(new Error(`Invalid domain or URL: ${rawInput}`), { status: 400 });
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw Object.assign(new Error('Only http and https protocols are supported.'), { status: 400 });
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!allowLocalhostForTest) {
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      net.isIP(hostname) !== 0
    ) {
      throw Object.assign(new Error(`Target host is not a public domain: ${hostname}`), { status: 400 });
    }
  }

  const rootDomain = hostname.replace(/^www\./, '');
  return {
    origin: parsed.origin,
    url: parsed.href,
    hostname,
    rootDomain,
  };
}

async function assertPublicHost(hostname, { allowLocalhostForTest = false } = {}) {
  if (allowLocalhostForTest && (hostname === '127.0.0.1' || hostname === 'localhost')) {
    return ['127.0.0.1'];
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`DNS resolution failed for ${hostname}`);
  }
  for (const r of records) {
    if (isPrivateOrReservedIp(r.address)) {
      throw Object.assign(new Error(`Blocked private/reserved IP target for ${hostname}`), { status: 403 });
    }
  }
  return records.map((r) => r.address);
}

export async function safeFetch(url, { method = 'GET', timeoutMs = 8000, maxBytes = 600_000, allowLocalhostForTest = false } = {}) {
  const parsed = new URL(url);
  await assertPublicHost(parsed.hostname, { allowLocalhostForTest });

  const res = await fetch(url, {
    method,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
    },
  });

  // 校验重定向后的最终落地地址，防止重定向 SSRF 绕过
  if (res.url) {
    const finalParsed = new URL(res.url);
    await assertPublicHost(finalParsed.hostname, { allowLocalhostForTest });
  }

  const headers = {};
  res.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });

  let text = '';
  if (method !== 'HEAD' && res.body) {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      chunks.push(value);
      if (total >= maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
    }
    text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  }

  return {
    status: res.status,
    ok: res.ok,
    finalUrl: res.url || url,
    headers,
    text,
  };
}

function extractMeta(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);
  const langMatch = html.match(/<html[^>]+lang=["']([^"']+)["']/i);
  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);

  const cleanText = (s) =>
    String(s || '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  return {
    title: cleanText(titleMatch?.[1] || '').slice(0, 200),
    description: cleanText(descMatch?.[1] || '').slice(0, 400),
    language: (langMatch?.[1] || '').trim() || null,
    canonicalUrl: canonicalMatch?.[1] || null,
  };
}

function extractContactsAndSocials(html) {
  // 提取公开邮箱并过滤掉静态资源图片后缀误匹配
  const rawEmails = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g) || [];
  const badExt = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf)$/i;
  const emails = [...new Set(rawEmails.map((e) => e.toLowerCase()).filter((e) => !badExt.test(e) && e.length <= 80))].slice(0, 15);

  // 提取常见社媒与企业主页链接
  const socialPatterns = {
    linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/[a-zA-Z0-9._%-]+/gi,
    x_twitter: /https?:\/\/(?:www\.)?(?:twitter\.com|x\.com)\/[a-zA-Z0-9_]{2,30}/gi,
    github: /https?:\/\/(?:www\.)?github\.com\/[a-zA-Z0-9_-]{2,40}/gi,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:@|channel\/|c\/)[a-zA-Z0-9._%-]+/gi,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9._]{2,35}/gi,
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9._-]{2,50}/gi,
    zhihu: /https?:\/\/(?:www\.)?zhihu\.com\/(?:org|people)\/[a-zA-Z0-9._-]+/gi,
    bilibili: /https?:\/\/space\.bilibili\.com\/\d+/gi,
    xiaohongshu: /https?:\/\/(?:www\.)?xiaohongshu\.com\/user\/profile\/[a-zA-Z0-9]+/gi,
  };

  const socials = {};
  for (const [platform, regex] of Object.entries(socialPatterns)) {
    const matches = [...new Set((html.match(regex) || []).map((u) => u.replace(/[.,;)]+$/, '')))];
    if (matches.length > 0) socials[platform] = matches.slice(0, 3);
  }

  // 提取中国大陆 ICP 备案号（国内企业背调高价值字段）
  const icpMatches = html.match(/[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领]ICP备\d{6,10}号(?:-\d+)?/g) || [];
  const icpFilings = [...new Set(icpMatches)];

  return { emails, socials, icpFilings };
}

function detectTechStack(html, headers, txtRecords) {
  const detected = [];
  const txtJoined = txtRecords.join('\n');

  for (const fp of TECH_FINGERPRINTS) {
    let matched = false;
    const evidence = [];

    if (fp.html) {
      for (const rx of fp.html) {
        if (rx.test(html)) {
          matched = true;
          evidence.push('html');
          break;
        }
      }
    }
    if (fp.headers) {
      for (const [hk, rx] of Object.entries(fp.headers)) {
        if (headers[hk] && rx.test(headers[hk])) {
          matched = true;
          evidence.push(`header:${hk}`);
        }
      }
    }
    if (fp.txt && txtJoined) {
      for (const rx of fp.txt) {
        if (rx.test(txtJoined)) {
          matched = true;
          evidence.push('dns_txt');
          break;
        }
      }
    }

    if (matched) {
      detected.push({ name: fp.name, category: fp.category, evidence: [...new Set(evidence)] });
    }
  }

  return detected;
}

async function analyzeDns(rootDomain, { skipDns = false } = {}) {
  if (skipDns) {
    return {
      mxRecords: [],
      emailProviders: [],
      transactionalEmailServices: [],
      hasSpf: false,
      hasDmarc: false,
      txtSignals: [],
    };
  }

  const [mxRes, txtRes, dmarcRes] = await Promise.allSettled([
    dns.resolveMx(rootDomain),
    dns.resolveTxt(rootDomain),
    dns.resolveTxt(`_dmarc.${rootDomain}`),
  ]);

  const mxRecords =
    mxRes.status === 'fulfilled'
      ? mxRes.value.sort((a, b) => a.priority - b.priority).map((r) => r.exchange.toLowerCase())
      : [];

  const txtRecords =
    txtRes.status === 'fulfilled' ? txtRes.value.map((parts) => parts.join('')) : [];

  const dmarcRecords =
    dmarcRes.status === 'fulfilled' ? dmarcRes.value.map((parts) => parts.join('')) : [];

  const emailProviders = [];
  for (const prov of EMAIL_PROVIDERS) {
    if (mxRecords.some((mx) => prov.mx.some((rx) => rx.test(mx)))) {
      emailProviders.push(prov.name);
    }
  }

  const spfRecord = txtRecords.find((t) => /^v=spf1/i.test(t)) || '';
  const transactionalEmailServices = [];
  for (const svc of TRANSACTIONAL_EMAIL_SPF) {
    if (spfRecord && svc.pattern.test(spfRecord)) {
      transactionalEmailServices.push(svc.name);
    }
  }

  const hasDmarc = dmarcRecords.some((t) => /^v=DMARC1/i.test(t));

  return {
    mxRecords: mxRecords.slice(0, 8),
    emailProviders,
    transactionalEmailServices,
    hasSpf: Boolean(spfRecord),
    hasDmarc,
    txtRecords,
  };
}

function parseRobotsAiRules(robotsTxt) {
  if (!robotsTxt) return { exists: false, blockedAiBots: [], allowedAiBots: [] };
  const targetBots = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Bytespider', 'CCBot'];
  const blockedAiBots = [];
  const allowedAiBots = [];

  for (const bot of targetBots) {
    const sectionRx = new RegExp(`User-agent:\\s*${bot}[\\s\\S]*?(?=User-agent:|$)`, 'i');
    const match = robotsTxt.match(sectionRx);
    if (match) {
      if (/Disallow:\s*\/\s*$/im.test(match[0])) blockedAiBots.push(bot);
      else allowedAiBots.push(bot);
    }
  }

  return {
    exists: true,
    hasSitemap: /Sitemap:\s*https?:\/\//i.test(robotsTxt),
    blockedAiBots,
    allowedAiBots,
  };
}

function detectPageSignalsFromLinks(html, origin) {
  const hrefs = [];
  const rx = /href=["']([^"']+)["']/gi;
  let m;
  while ((m = rx.exec(html)) !== null) {
    hrefs.push(m[1]);
  }

  const findMatch = (pattern) => {
    const hit = hrefs.find((h) => pattern.test(h));
    if (!hit) return null;
    try {
      return new URL(hit, origin).href;
    } catch {
      return hit;
    }
  };

  return {
    pricingUrl: findMatch(/\/(pricing|plans|price|billing|packages?)(\/|\?|#|$)/i),
    careersUrl: findMatch(/\/(careers|jobs|join-us|join|hiring|recruit)(\/|\?|#|$)/i),
    docsUrl: findMatch(/(docs\.|\/(docs|documentation|api|developers|developer))(\/|\?|#|$)/i),
    blogUrl: findMatch(/\/(blog|news|insights|articles)(\/|\?|#|$)/i),
    aboutUrl: findMatch(/\/(about|about-us|company|team)(\/|\?|#|$)/i),
    contactUrl: findMatch(/\/(contact|contact-us|support)(\/|\?|#|$)/i),
    loginUrl: findMatch(/(app\.|dashboard\.|\/(login|signin|sign-in|signup|register))(\/|\?|#|$)/i),
  };
}

function computeCommercialScore({ techStack, signals, dnsInfo, contacts, httpsEnabled }) {
  let score = 15; // 网站可访问基础分
  if (httpsEnabled) score += 10;
  if (signals.pricingUrl) score += 18;
  if (signals.careersUrl) score += 10;
  if (signals.docsUrl || signals.loginUrl) score += 10;

  const categories = new Set(techStack.map((t) => t.category));
  if (categories.has('payment')) score += 12;
  if (categories.has('crm_marketing') || categories.has('support_chat')) score += 10;
  if (categories.has('analytics') || categories.has('ads')) score += 5;
  if (dnsInfo.emailProviders.length > 0) score += 5;
  if (dnsInfo.hasSpf && dnsInfo.hasDmarc) score += 5;
  if (contacts.emails.length > 0 || Object.keys(contacts.socials).length > 0) score += 5;

  const finalScore = Math.min(100, score);
  let tier = 'early_or_static';
  if (finalScore >= 75) tier = 'high_commercial_maturity';
  else if (finalScore >= 50) tier = 'active_commercial';

  return { score: finalScore, tier };
}

/**
 * 单个企业域名全维度背调主入口
 */
export async function analyzeDomain(rawDomain, options = {}) {
  const startedAt = Date.now();
  const timeoutMs = Math.min(Number(options.timeoutMs || 8000), 20_000);
  const probeSubpages = options.probeSubpages !== false;
  const allowLocalhostForTest = Boolean(options.allowLocalhostForTest);

  const target = normalizeTargetUrl(rawDomain, { allowLocalhostForTest });

  // 1. 抓取首页（若 https 失败且未显式指定协议，尝试 http 回退）
  let homeRes;
  try {
    homeRes = await safeFetch(target.url, { timeoutMs, allowLocalhostForTest });
  } catch (err) {
    if (!/^https?:\/\//i.test(String(rawDomain).trim()) && target.url.startsWith('https://')) {
      const httpUrl = target.url.replace(/^https:\/\//, 'http://');
      homeRes = await safeFetch(httpUrl, { timeoutMs, allowLocalhostForTest });
    } else {
      throw err;
    }
  }

  const finalOrigin = new URL(homeRes.finalUrl).origin;
  const httpsEnabled = homeRes.finalUrl.startsWith('https://');
  const html = homeRes.text || '';

  // 2. 并发：DNS 情报 + robots.txt + llms.txt + 关键商机子页轻探针
  const dnsPromise = analyzeDns(target.rootDomain, { skipDns: allowLocalhostForTest });
  const linkSignals = detectPageSignalsFromLinks(html, finalOrigin);

  const subChecks = probeSubpages
    ? await Promise.allSettled([
        safeFetch(`${finalOrigin}/robots.txt`, { timeoutMs: 4000, maxBytes: 50_000, allowLocalhostForTest }),
        safeFetch(`${finalOrigin}/llms.txt`, { timeoutMs: 4000, maxBytes: 50_000, allowLocalhostForTest }),
        linkSignals.pricingUrl
          ? Promise.resolve({ ok: true, finalUrl: linkSignals.pricingUrl })
          : safeFetch(`${finalOrigin}/pricing`, { method: 'HEAD', timeoutMs: 3500, allowLocalhostForTest }),
        linkSignals.careersUrl
          ? Promise.resolve({ ok: true, finalUrl: linkSignals.careersUrl })
          : safeFetch(`${finalOrigin}/careers`, { method: 'HEAD', timeoutMs: 3500, allowLocalhostForTest }),
      ])
    : [];

  const dnsInfo = await dnsPromise;
  const robotsRes = subChecks[0]?.status === 'fulfilled' && subChecks[0].value.ok ? subChecks[0].value.text : '';
  const llmsTxtExists = Boolean(
    subChecks[1]?.status === 'fulfilled' &&
      subChecks[1].value.ok &&
      subChecks[1].value.text.length > 20 &&
      !/<html/i.test(subChecks[1].value.text.slice(0, 200))
  );

  if (!linkSignals.pricingUrl && subChecks[2]?.status === 'fulfilled' && subChecks[2].value.ok) {
    linkSignals.pricingUrl = subChecks[2].value.finalUrl;
  }
  if (!linkSignals.careersUrl && subChecks[3]?.status === 'fulfilled' && subChecks[3].value.ok) {
    linkSignals.careersUrl = subChecks[3].value.finalUrl;
  }

  // 若首页没抓到邮箱且存在 contact 页，可顺手轻抓一次 contact 页（单次额外请求）
  let combinedHtml = html;
  const initialContacts = extractContactsAndSocials(html);
  if (probeSubpages && initialContacts.emails.length === 0 && linkSignals.contactUrl && linkSignals.contactUrl.startsWith(finalOrigin)) {
    try {
      const contactRes = await safeFetch(linkSignals.contactUrl, { timeoutMs: 4500, maxBytes: 250_000, allowLocalhostForTest });
      if (contactRes.ok && contactRes.text) {
        combinedHtml = `${html}\n${contactRes.text}`;
      }
    } catch {
      // ignore contact page fetch errors
    }
  }

  const meta = extractMeta(html);
  const contacts = extractContactsAndSocials(combinedHtml);
  const techStack = detectTechStack(html, homeRes.headers, dnsInfo.txtRecords || []);
  const robotsAi = parseRobotsAiRules(robotsRes);

  const commercialSignals = {
    hasPricingPage: Boolean(linkSignals.pricingUrl),
    pricingUrl: linkSignals.pricingUrl,
    hasCareersPage: Boolean(linkSignals.careersUrl),
    careersUrl: linkSignals.careersUrl,
    hasDeveloperDocs: Boolean(linkSignals.docsUrl),
    docsUrl: linkSignals.docsUrl,
    hasCustomerPortalOrLogin: Boolean(linkSignals.loginUrl),
    blogUrl: linkSignals.blogUrl,
    aboutUrl: linkSignals.aboutUrl,
    contactUrl: linkSignals.contactUrl,
    hasLlmsTxt: llmsTxtExists,
    robotsAi,
  };

  const maturity = computeCommercialScore({
    techStack,
    signals: linkSignals,
    dnsInfo,
    contacts,
    httpsEnabled,
  });

  // 按类别汇总技术栈，方便下游 AI 直接读
  const techByCategory = {};
  for (const item of techStack) {
    if (!techByCategory[item.category]) techByCategory[item.category] = [];
    techByCategory[item.category].push(item.name);
  }

  return {
    domain: target.rootDomain,
    finalUrl: homeRes.finalUrl,
    httpStatus: homeRes.status,
    httpsEnabled,
    meta,
    commercialMaturity: maturity,
    techStackCount: techStack.length,
    techByCategory,
    techStack,
    commercialSignals,
    contacts,
    emailInfrastructure: {
      providers: dnsInfo.emailProviders,
      transactionalServices: dnsInfo.transactionalEmailServices,
      hasSpf: dnsInfo.hasSpf,
      hasDmarc: dnsInfo.hasDmarc,
      mxRecords: dnsInfo.mxRecords,
    },
    analyzedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
  };
}

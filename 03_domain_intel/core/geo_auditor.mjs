import { normalizeTargetUrl, safeFetch } from './analyzer.mjs';
import { htmlToCleanMarkdown, estimateTokens } from './web_reader.mjs';

/**
 * 网站 GEO（生成式引擎优化）/ AI 可读性与 SEO 体检引擎
 * 帮 SEO/GEO 代理机构、独立站站长与 AI Agent 量化评估网站被 ChatGPT / Claude / Perplexity / Google AI 引用和抓取的友好度
 */

const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'Bytespider',
  'CCBot',
];

function parseDetailedRobots(robotsTxt) {
  if (!robotsTxt || /<html/i.test(robotsTxt.slice(0, 200))) {
    return {
      exists: false,
      hasSitemapDirective: false,
      sitemapUrls: [],
      wildcardBlocksAll: false,
      botPolicies: Object.fromEntries(AI_CRAWLERS.map((b) => [b, 'default_allow'])),
      blockedBots: [],
      allowedBots: [],
    };
  }

  const sitemapUrls = [];
  const smRx = /^Sitemap:\s*(https?:\/\/\S+)/gim;
  let sm;
  while ((sm = smRx.exec(robotsTxt)) !== null && sitemapUrls.length < 10) {
    sitemapUrls.push(sm[1].trim());
  }

  // 按 User-agent 区块切分解析
  const blocks = [];
  let currentAgents = [];
  let currentRules = [];
  const flush = () => {
    if (currentAgents.length > 0) {
      blocks.push({ agents: currentAgents, rules: currentRules });
    }
    currentAgents = [];
    currentRules = [];
  };

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const uaMatch = line.match(/^User-agent:\s*(.+)$/i);
    if (uaMatch) {
      if (currentRules.length > 0) flush();
      currentAgents.push(uaMatch[1].trim().toLowerCase());
      continue;
    }
    const ruleMatch = line.match(/^(Allow|Disallow):\s*(.*)$/i);
    if (ruleMatch && currentAgents.length > 0) {
      currentRules.push({ type: ruleMatch[1].toLowerCase(), path: ruleMatch[2].trim() });
    }
  }
  flush();

  const evalRules = (rules) => {
    const hasRootDisallow = rules.some((r) => r.type === 'disallow' && r.path === '/');
    const hasRootAllow = rules.some((r) => r.type === 'allow' && r.path === '/');
    if (hasRootAllow) return 'explicit_allow';
    if (hasRootDisallow) return 'blocked';
    return 'explicit_allow';
  };

  const wildcardBlock = blocks.find((b) => b.agents.includes('*'));
  const wildcardBlocksAll = Boolean(wildcardBlock && evalRules(wildcardBlock.rules) === 'blocked');

  const botPolicies = {};
  const blockedBots = [];
  const allowedBots = [];

  for (const bot of AI_CRAWLERS) {
    const lower = bot.toLowerCase();
    const specific = blocks.find((b) => b.agents.includes(lower));
    let policy;
    if (specific) {
      policy = evalRules(specific.rules);
    } else if (wildcardBlocksAll) {
      policy = 'blocked_by_wildcard';
    } else {
      policy = 'default_allow';
    }
    botPolicies[bot] = policy;
    if (policy === 'blocked' || policy === 'blocked_by_wildcard') blockedBots.push(bot);
    else allowedBots.push(bot);
  }

  return {
    exists: true,
    hasSitemapDirective: sitemapUrls.length > 0,
    sitemapUrls,
    wildcardBlocksAll,
    botPolicies,
    blockedBots,
    allowedBots,
  };
}

function extractJsonLdSchemas(html) {
  const types = new Set();
  let validBlocks = 0;
  let invalidBlocks = 0;

  const rx = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = rx.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim());
      validBlocks += 1;
      const collect = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(collect);
          return;
        }
        if (node['@type']) {
          if (Array.isArray(node['@type'])) node['@type'].forEach((t) => types.add(String(t)));
          else types.add(String(node['@type']));
        }
        if (node['@graph']) collect(node['@graph']);
      };
      collect(parsed);
    } catch {
      invalidBlocks += 1;
    }
  }

  return {
    validBlocks,
    invalidBlocks,
    schemaTypes: [...types],
  };
}

function inspectSemanticHtml(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const descText = descMatch ? descMatch[1].trim() : '';

  const hasCanonical = /<link[^>]+rel=["']canonical["'][^>]+href=/i.test(html);
  const hasOgTitle = /<meta[^>]+property=["']og:title["']/i.test(html);
  const hasOgDesc = /<meta[^>]+property=["']og:description["']/i.test(html);
  const hasOgImage = /<meta[^>]+property=["']og:image["']/i.test(html);
  const hasTwitterCard = /<meta[^>]+name=["']twitter:card["']/i.test(html);
  const hasLangAttr = /<html[^>]+lang=["'][^"']+["']/i.test(html);
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  const hasNoIndex = /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html);

  const h1Count = (html.match(/<h1\b/gi) || []).length;
  const h2Count = (html.match(/<h2\b/gi) || []).length;
  const h3Count = (html.match(/<h3\b/gi) || []).length;
  const hasMainOrArticle = /<(main|article)\b/i.test(html);

  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  const imgsWithAlt = imgTags.filter((tag) => /\balt=["'][^"']+["']/i.test(tag)).length;

  return {
    titleLength: titleText.length,
    title: titleText.slice(0, 160),
    descriptionLength: descText.length,
    description: descText.slice(0, 300),
    hasCanonical,
    openGraph: { hasOgTitle, hasOgDesc, hasOgImage, hasTwitterCard },
    hasLangAttr,
    hasViewport,
    hasNoIndex,
    headings: { h1Count, h2Count, h3Count },
    hasMainOrArticle,
    images: {
      total: imgTags.length,
      withAlt: imgsWithAlt,
      altCoveragePercent: imgTags.length > 0 ? Math.round((imgsWithAlt / imgTags.length) * 100) : 100,
    },
  };
}

/**
 * 网站 GEO / AI 可读性与 SEO 全面体检主入口
 */
export async function auditWebsiteGeo(rawUrl, options = {}) {
  const startedAt = Date.now();
  const timeoutMs = Math.min(Number(options.timeoutMs || 10_000), 20_000);
  const allowLocalhostForTest = Boolean(options.allowLocalhostForTest);

  const target = normalizeTargetUrl(rawUrl, { allowLocalhostForTest });
  const pageRes = await safeFetch(target.url, { timeoutMs, maxBytes: 1_200_000, allowLocalhostForTest });
  const finalOrigin = new URL(pageRes.finalUrl).origin;
  const html = pageRes.text || '';

  // 并发探测 AI 发现核心文件：robots.txt, llms.txt, llms-full.txt, sitemap.xml
  const [robotsRes, llmsRes, llmsFullRes, sitemapRes] = await Promise.allSettled([
    safeFetch(`${finalOrigin}/robots.txt`, { timeoutMs: 4500, maxBytes: 80_000, allowLocalhostForTest }),
    safeFetch(`${finalOrigin}/llms.txt`, { timeoutMs: 4500, maxBytes: 80_000, allowLocalhostForTest }),
    safeFetch(`${finalOrigin}/llms-full.txt`, { timeoutMs: 4500, maxBytes: 80_000, allowLocalhostForTest }),
    safeFetch(`${finalOrigin}/sitemap.xml`, { method: 'HEAD', timeoutMs: 4500, allowLocalhostForTest }),
  ]);

  const robotsTxt = robotsRes.status === 'fulfilled' && robotsRes.value.ok ? robotsRes.value.text : '';
  const robots = parseDetailedRobots(robotsTxt);

  const isPlainTextFile = (resObj) =>
    Boolean(
      resObj.status === 'fulfilled' &&
        resObj.value.ok &&
        resObj.value.text &&
        resObj.value.text.trim().length > 20 &&
        !/^\s*<!doctype\s+html|^\s*<html/i.test(resObj.value.text.slice(0, 200))
    );

  const hasLlmsTxt = isPlainTextFile(llmsRes);
  const hasLlmsFullTxt = isPlainTextFile(llmsFullRes);
  const hasSitemapXml =
    (sitemapRes.status === 'fulfilled' && sitemapRes.value.ok) || robots.hasSitemapDirective;

  const jsonLd = extractJsonLdSchemas(html);
  const semantic = inspectSemanticHtml(html);

  const { markdown, tables } = htmlToCleanMarkdown(html, pageRes.finalUrl, {
    mainContentOnly: true,
    includeLinks: false,
  });

  const rawHtmlBytes = Buffer.byteLength(html, 'utf8');
  const cleanTextBytes = Buffer.byteLength(markdown, 'utf8');
  const signalToNoisePercent =
    rawHtmlBytes > 0 ? Math.round((cleanTextBytes / rawHtmlBytes) * 1000) / 10 : 0;
  const estimatedPageTokens = estimateTokens(markdown);
  const rawHtmlTokens = estimateTokens(html);
  const likelyJsRenderedSpa = cleanTextBytes < 250 && rawHtmlBytes > 8_000;

  // === 5 维度透明评分（总分 100） ===
  const recommendations = [];

  // 1. AI Crawler Access (25 分)
  let crawlerScore = 25;
  const searchAiBots = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot'];
  const blockedCoreBots = searchAiBots.filter((b) => robots.blockedBots.includes(b));
  if (semantic.hasNoIndex) {
    crawlerScore = 0;
    recommendations.push({
      priority: 'high',
      area: 'ai_crawler_access',
      issue: 'Page contains <meta name="robots" content="noindex">.',
      fix: 'Remove noindex on public pages you want AI search engines to index and cite.',
    });
  } else if (blockedCoreBots.length > 0) {
    crawlerScore = Math.max(0, 25 - blockedCoreBots.length * 6);
    recommendations.push({
      priority: 'high',
      area: 'ai_crawler_access',
      issue: `robots.txt blocks major AI search crawlers: ${blockedCoreBots.join(', ')}.`,
      fix: 'Allow OAI-SearchBot, GPTBot, ClaudeBot, and PerplexityBot in /robots.txt for public marketing/docs pages.',
    });
  }
  if (!robots.exists) {
    crawlerScore = Math.max(0, crawlerScore - 3);
    recommendations.push({
      priority: 'low',
      area: 'ai_crawler_access',
      issue: 'Missing /robots.txt file.',
      fix: 'Add /robots.txt referencing your Sitemap URL and explicit AI crawler policy.',
    });
  }

  // 2. LLM Discovery Files (20 分)
  let discoveryScore = 0;
  if (hasLlmsTxt) discoveryScore += 12;
  else {
    recommendations.push({
      priority: 'medium',
      area: 'llms_discovery',
      issue: 'Missing /llms.txt index file.',
      fix: 'Publish a concise Markdown /llms.txt at site root listing your product summary, pricing, docs, and key pages for AI agents.',
    });
  }
  if (hasLlmsFullTxt) discoveryScore += 3;
  if (hasSitemapXml) discoveryScore += 5;
  else {
    recommendations.push({
      priority: 'medium',
      area: 'llms_discovery',
      issue: 'No /sitemap.xml detected.',
      fix: 'Publish /sitemap.xml and declare Sitemap: https://your-domain/sitemap.xml inside /robots.txt.',
    });
  }

  // 3. Structured Data & Entity Clarity (20 分)
  let schemaScore = 0;
  if (jsonLd.validBlocks > 0) schemaScore += 12;
  else {
    recommendations.push({
      priority: 'high',
      area: 'structured_data',
      issue: 'No JSON-LD (Schema.org) structured data found.',
      fix: 'Embed JSON-LD (e.g. Organization, Product, SoftwareApplication, FAQPage) so LLMs extract exact pricing, features, and brand facts reliably.',
    });
  }
  if (jsonLd.schemaTypes.length >= 2) schemaScore += 3;
  if (semantic.openGraph.hasOgTitle && semantic.openGraph.hasOgDesc) schemaScore += 3;
  if (semantic.openGraph.hasOgImage || semantic.openGraph.hasTwitterCard) schemaScore += 2;

  // 4. Content Extractability & Token Efficiency (20 分)
  let extractScore = 0;
  if (!likelyJsRenderedSpa && cleanTextBytes >= 300) extractScore += 10;
  else {
    recommendations.push({
      priority: 'high',
      area: 'content_extractability',
      issue: 'Very low server-rendered text (likely client-side JS SPA or thin content).',
      fix: 'Enable SSR/SSG pre-rendering for key pages because many AI fetchers do not execute heavy client-side JavaScript.',
    });
  }
  if (semantic.hasMainOrArticle) extractScore += 4;
  else {
    recommendations.push({
      priority: 'low',
      area: 'content_extractability',
      issue: 'No semantic <main> or <article> container found.',
      fix: 'Wrap core page content in <main> or <article> tags so LLM readers cleanly separate content from navigation.',
    });
  }
  if (signalToNoisePercent >= 10) extractScore += 4;
  else if (signalToNoisePercent >= 4) extractScore += 2;
  if (semantic.headings.h1Count === 1 && semantic.headings.h2Count >= 1) extractScore += 2;

  // 5. Technical SEO & Metadata Hygiene (15 分)
  let techScore = 0;
  if (pageRes.finalUrl.startsWith('https://')) techScore += 3;
  if (semantic.titleLength >= 10 && semantic.titleLength <= 70) techScore += 3;
  else if (semantic.titleLength > 0) techScore += 1;
  if (semantic.descriptionLength >= 40 && semantic.descriptionLength <= 180) techScore += 3;
  else {
    recommendations.push({
      priority: 'medium',
      area: 'technical_seo',
      issue: semantic.descriptionLength === 0 ? 'Missing meta description.' : `Meta description length (${semantic.descriptionLength}) is outside optimal 40-180 chars.`,
      fix: 'Write a factual 120-160 char meta description summarizing what your product does and who it is for.',
    });
  }
  if (semantic.hasCanonical) techScore += 3;
  if (semantic.hasLangAttr && semantic.hasViewport) techScore += 3;

  const totalScore = Math.min(100, crawlerScore + discoveryScore + schemaScore + extractScore + techScore);
  const grade = totalScore >= 85 ? 'A' : totalScore >= 70 ? 'B' : totalScore >= 55 ? 'C' : totalScore >= 40 ? 'D' : 'F';

  return {
    url: target.url,
    finalUrl: pageRes.finalUrl,
    httpStatus: pageRes.status,
    httpsEnabled: pageRes.finalUrl.startsWith('https://'),
    geoScore: {
      total: totalScore,
      grade,
      breakdown: {
        aiCrawlerAccess: { score: crawlerScore, max: 25 },
        llmsDiscovery: { score: discoveryScore, max: 20 },
        structuredData: { score: schemaScore, max: 20 },
        contentExtractability: { score: extractScore, max: 20 },
        technicalSeo: { score: techScore, max: 15 },
      },
    },
    aiCrawlerPolicy: robots,
    discoveryFiles: {
      hasLlmsTxt,
      hasLlmsFullTxt,
      hasSitemapXml,
      llmsTxtUrl: hasLlmsTxt ? `${finalOrigin}/llms.txt` : null,
    },
    structuredData: jsonLd,
    contentEfficiency: {
      rawHtmlBytes,
      cleanTextBytes,
      signalToNoisePercent,
      rawHtmlEstimatedTokens: rawHtmlTokens,
      cleanTextEstimatedTokens: estimatedPageTokens,
      likelyJsRenderedSpa,
      structuredTableCount: tables.length,
    },
    semanticMeta: semantic,
    recommendations,
    auditedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
  };
}

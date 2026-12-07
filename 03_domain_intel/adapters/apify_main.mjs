import { Actor } from 'apify';
import { analyzeDomain } from '../core/analyzer.mjs';

await Actor.init();

try {
  const input = (await Actor.getInput()) || {};
  const rawList = [];

  if (typeof input.domain === 'string' && input.domain.trim()) {
    rawList.push(input.domain.trim());
  }
  if (Array.isArray(input.domains)) {
    for (const d of input.domains) {
      if (typeof d === 'string' && d.trim()) rawList.push(d.trim());
    }
  }

  const uniqueDomains = [...new Set(rawList)].slice(0, Number(input.maxDomains || 100));
  if (uniqueDomains.length === 0) {
    throw new Error('Provide at least one domain in `domain` or `domains`.');
  }

  const probeSubpages = input.probeSubpages !== false;
  const timeoutMs = Number(input.timeoutMs || 8000);
  const concurrency = Math.max(1, Math.min(Number(input.concurrency || 5), 10));

  let limitReached = false;
  let cursor = 0;

  async function worker() {
    while (!limitReached) {
      const idx = cursor;
      cursor += 1;
      if (idx >= uniqueDomains.length) break;

      const target = uniqueDomains[idx];
      try {
        const result = await analyzeDomain(target, { probeSubpages, timeoutMs });
        await Actor.pushData({ status: 'ok', input: target, ...result });

        // 仅在域名成功分析后按次计费
        try {
          const chargeRes = await Actor.charge({ eventName: 'domain-analyzed', count: 1 });
          if (chargeRes && chargeRes.eventChargeLimitReached) {
            Actor.log.warning('User maximum spending limit reached. Stopping remaining domains.');
            limitReached = true;
            break;
          }
        } catch (chargeErr) {
          Actor.log.debug(`PPE charge skipped or dry-run: ${chargeErr.message}`);
        }
      } catch (err) {
        Actor.log.warning(`Failed analyzing ${target}: ${err.message}`);
        await Actor.pushData({
          status: 'error',
          input: target,
          error: err.message,
          analyzedAt: new Date().toISOString(),
        });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, uniqueDomains.length) }, () => worker()));
} catch (err) {
  Actor.log.error(`Domain intel actor failed: ${err.message}`);
  throw err;
} finally {
  await Actor.exit();
}

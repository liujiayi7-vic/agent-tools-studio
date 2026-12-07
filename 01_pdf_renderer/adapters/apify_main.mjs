import { Actor } from 'apify';
import { renderDocumentToPdf } from '../core/renderer.mjs';

await Actor.init();

try {
  const input = (await Actor.getInput()) || {};
  const docs = Array.isArray(input.documents) && input.documents.length > 0 ? input.documents : [input];

  const kvStore = await Actor.openKeyValueStore();
  const maxBatch = Math.min(docs.length, 50);

  for (let i = 0; i < maxBatch; i += 1) {
    const docInput = docs[i];
    const result = await renderDocumentToPdf(docInput);

    const storeKey = `pdf_${i + 1}_${result.fileId}.pdf`;
    await kvStore.setValue(storeKey, result.pdfBuffer, { contentType: 'application/pdf' });
    const pdfUrl =
      typeof kvStore.getPublicUrl === 'function'
        ? kvStore.getPublicUrl(storeKey)
        : `https://api.apify.com/v2/key-value-stores/${kvStore.id}/records/${storeKey}`;

    const record = {
      index: i + 1,
      filename: result.filename,
      template: result.template,
      pdfUrl,
      sizeBytes: result.sizeBytes,
      pageCount: result.pageCount,
      renderMs: result.renderMs,
      engine: result.engine,
      invoiceSummary: result.invoiceSummary || undefined,
      pdfBase64: docInput.includeBase64 ? result.pdfBuffer.toString('base64') : undefined,
    };

    await Actor.pushData(record);

    // 仅在 PDF 成功渲染并入库后再按次计费
    try {
      const chargeRes = await Actor.charge({ eventName: 'pdf-rendered', count: 1 });
      if (chargeRes && chargeRes.eventChargeLimitReached) {
        Actor.log.warning('User maximum spending limit reached. Stopping batch gracefully.');
        break;
      }
    } catch (chargeErr) {
      // 本地无 PPE 环境时安全跳过，不中断结果输出
      Actor.log.debug(`PPE charge skipped or dry-run: ${chargeErr.message}`);
    }
  }
} catch (err) {
  Actor.log.error(`PDF render failed: ${err.message}`);
  throw err;
} finally {
  await Actor.exit();
}

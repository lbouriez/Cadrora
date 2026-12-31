// Explicit, offline load rehearsal on a disposable studio. No user photos or provider credentials.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { IMPORT_CHUNK_SIZE } from '../../src/shared/constants/index.ts';
import { PUBLICATION_SUMMARY_SQL } from '../../src/server/repositories/publicationSummarySql.ts';
import { buildStudio, createGallery, importBatch, journalCounts, openStudio, publish } from './studio.mjs';

async function exercise(studio, owner, count) {
  const gallery = await createGallery(owner, { title: 'Volume ' + count, listed: false });
  let polls = 0;
  let finished = 0;
  const report = (response) => {
    if (response.url().endsWith('/publication') && response.request().method() === 'GET') polls++;
    if (response.url().endsWith('/finalize') && response.status() === 200 && ++finished % 100 === 0) {
      console.log(finished + '/' + count + ' photos acknowledged');
    }
  };
  owner.on('response', report);
  const session = await owner.context().newCDPSession(owner);
  await session.send('Performance.enable');
  let highest = 0;
  let samples = 0;
  const sample = async () => {
    const { metrics } = await session.send('Performance.getMetrics');
    highest = Math.max(highest, metrics.find(({ name }) => name === 'JSHeapUsedSize').value);
    samples++;
  };
  await sample();
  // Constructing synthetic JPEGs is test setup. Both timings start at the
  // actual file-selection event and stay on the same browser clock.
  await owner.evaluate(() => {
    document.addEventListener('change', (event) => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'file') {
        performance.mark('volume-selected');
      }
    }, { capture: true, once: true });
  });
  const monitor = setInterval(() => void sample().catch(() => undefined), 750);
  try {
    await importBatch(owner, count);
    const readyMs = await owner.evaluate(() => performance.measure('volume-ready', 'volume-selected').duration);
    const published = await publish(owner, 'unlisted');
    const publishedMs = await owner.evaluate(() => performance.measure('volume-published', 'volume-selected').duration);
    assert.ok(publishedMs >= readyMs && readyMs > 0);
    await sample();
    assert.equal(published.publishedPhotos, count);
    assert.equal(finished, count);
    assert.deepEqual(await journalCounts(owner), [0, 0, 0]);
    const result = await studio.db.prepare(PUBLICATION_SUMMARY_SQL).bind(gallery.id).all();
    assert.equal(result.results[0].published_photos, count);
    const done = await studio.db.prepare('SELECT state,total_photos,completed_photos FROM imports WHERE event_id=?')
      .bind(gallery.id).first();
    assert.deepEqual(done, { state: 'completed', total_photos: count, completed_photos: count });
    const activeRequests = polls;
    assert.ok(activeRequests <= Math.ceil(count / IMPORT_CHUNK_SIZE) + 2, 'Reads bounded by declared chunks, start and settlement');
    await delay(6800);
    assert.equal(polls, activeRequests, 'No periodic summary fetch during two idle periods');
    console.log(JSON.stringify({ count, readyMs: Math.round(readyMs),
      publishedMs: Math.round(publishedMs), heapPeakMiB: Math.round(highest / 1048576 * 10) / 10, samples,
      summaryReadsAtRest: polls - activeRequests, summaryGets: activeRequests, rowsReadOneSummary: result.meta.rows_read }));
  } finally {
    clearInterval(monitor);
    owner.off('response', report);
    await session.detach();
  }
}

buildStudio();
const studio = await openStudio();
try {
  const owner = await studio.login();
  const sizes = process.argv.includes('--largest-only') ? [2000] : [50, 200, 2000];
  for (const count of sizes) await exercise(studio, owner, count);
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
}

import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { pilotDocument } from '../../scripts/pilot/build.mjs';
import { pilotModel } from '../../scripts/pilot/metrics.mjs';

const executablePath = process.env.CADRORA_TEST_CHROMIUM;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.name));
  page.on('request', () => errors.push('unexpected request'));
  await page.setContent(await pilotDocument());
  for (const [width, height] of [[320, 568], [390, 844], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.CADRORA_CAPTURE === 'true') {
      await page.screenshot({ path: '.artifacts/pilot-' + width + '.png', fullPage: false });
    }
  }
  assert.equal(await page.locator('[data-metric=completed]').textContent(), '0 / 5');
  const model = pilotModel();
  const data = model.blank();
  for (const [index, row] of data.entries()) {
    await page.locator('#tab-' + index).click();
    for (const [, fields] of model.sectionsByName) {
      for (const [key, values] of Object.entries(fields)) {
        row[key] = String(values[0]);
        if (key === 'help' && index === 2) row[key] = 'technical';
        if (key === 'followupHelp' && index === 4) row[key] = 'technical';
        if (key === 'host' && index === 3) row[key] = 'no';
        if (key === 'active') row[key] = String(60 + 60 * index);
        const field = page.locator('[name=' + key + ']');
        if (typeof values[0] === 'number') await field.fill(row[key]);
        else await field.selectOption(row[key]);
      }
    }
  }
  await page.locator('#language').click();
  assert.equal(await page.locator('h1').textContent(), 'First delivery');
  assert.equal(await page.locator('[data-metric=completed]').textContent(), '5 / 5');
  assert.equal(await page.locator('[data-metric=verified]').textContent(), '4');
  assert.equal(await page.locator('[data-metric=median]').textContent(), '180 s');
  assert.equal(await page.locator('[data-metric=cycles]').textContent(), '3');
  assert.equal(await page.locator('[data-metric=helpedAfter]').textContent(), '1');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.primary').click()]);
  const raw = await readFile(await download.path());
  assert.deepEqual(JSON.parse(raw.toString()), { format: 'cadrora-pilot-3', rows: data });
  for (const key of ['site', 'gallery', 'host']) await page.locator('[name=' + key + ']').selectOption('');
  assert.equal(await page.locator('[data-metric=exposures]').textContent(), '4 / 5');
  assert.equal(await page.locator('[data-metric=recall]').textContent(), '3');
  assert.equal(await page.locator('[data-metric=recall] + span').textContent(), 'Decision after five trials');
  assert.equal(await page.locator('[data-metric=completed]').textContent(), '5 / 5');
  assert.equal(await page.locator('[data-metric=verified]').textContent(), '4');
  assert.equal(await page.locator('[data-metric=median]').textContent(), '180 s');
  await page.locator('[name=privacyStop]').selectOption('yes');
  assert.equal(await page.locator('[name=verified]').isDisabled(), true);
  assert.equal(await page.locator('[name=verified]').inputValue(), 'no');
  await page.getByRole('alert').filter({ hasText: 'Stop this trial' }).waitFor();
  assert.equal(await page.locator('[data-metric=privacyStops]').textContent(), '1');
  assert.equal(await page.locator('[data-metric=verified] + span').textContent(), 'Review this step');
  assert.equal(await page.locator('[data-metric=verified]').textContent(), '3');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Resume a study').click()]);
  await picker.setFiles({ name: 'synthetic.json', mimeType: 'application/json', buffer: raw });
  await page.getByText('Results loaded.').waitFor();
  assert.equal(await page.locator('[data-metric=verified]').textContent(), '4');
  const earlier = structuredClone(data);
  for (const row of earlier) delete row.followupHelp;
  const [legacyPicker] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Resume a study').click()]);
  await legacyPicker.setFiles({ name: 'earlier.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'cadrora-pilot-2', rows: earlier })) });
  await page.locator('[data-metric=completed]').filter({ hasText: '0 / 5' }).waitFor();
  await page.locator('#tab-2').click();
  await page.getByText('Earlier record, overall help with no timing · Technical intervention').waitFor();
  assert.equal(await page.locator('[name=help]').inputValue(), '');
  assert.equal(await page.locator('[name=followupHelp]').inputValue(), '');
  assert.deepEqual(errors, []);
  console.log('Offline sheet only. Fictional inputs, two thresholds, mobile widths and private save/reload verified.');
} finally { await browser.close(); }

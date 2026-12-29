import assert from 'node:assert/strict';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { serve } from './server.mjs';
import { cues, shots, duration, captions, out } from './film.mjs';

const server = serve(0);
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal((await fetch(base + '/../package.json')).status, 404);
  assert.equal(captions.srt.split(' --> ').length - 1, cues.length);
  await page.goto(base + '/review');
  await page.locator('nav button').last().click();
  await page.waitForFunction(
    (time) => document.querySelector('video').currentTime >= time,
    shots.at(-1).time
  );
  await page.goto(base);
  await page.click('#check');
  await page.locator('#check', { hasText: 'Mic off' }).waitFor();
  await page.selectOption('#mic', { index: 1 });
  await page.waitForFunction(
    () =>
      !document.querySelector('#mic').disabled &&
      document.querySelector('#level').value > 0
  );
  await page.click('#record');
  await page.waitForFunction(
    () => document.querySelector('video').currentTime > 0
  );
  const take = page.locator('#takes');
  await take.getByText(/Film starts at/).waitFor();
  const lead = Number((await take.innerText()).match(/starts at ([\d.]+)s/)[1]);
  assert(lead >= 2.9 && lead < 5);
  if (!process.env.FULL_TAKE)
    await page
      .locator('video')
      .first()
      .evaluate((v) => (v.currentTime = v.duration - 0.5));
  await page
    .locator('#status', { hasText: '+3s' })
    .waitFor({ timeout: duration * 1000 + 12000 });
  assert.equal(
    await page.locator('[aria-current]').innerText(),
    cues.at(-1).text
  );
  const voice = page.getByText('Save Voice');
  const tailStart = Date.now();
  await voice.waitFor();
  assert(Date.now() - tailStart > 2500);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    voice.click(),
  ]);
  assert((await stat(await download.path())).size > 1000);
  if (process.env.FULL_TAKE) {
    await download.saveAs(out + '/test-voice.webm');
    console.log(await page.locator('#takes').innerText());
  }
  assert.deepEqual(errors, []);
  console.log(
    'Verified review, mic, pre-roll, prompter, tail and voice download for',
    duration,
    'seconds'
  );
} finally {
  await browser?.close();
  server.close();
}

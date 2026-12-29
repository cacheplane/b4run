import assert from 'node:assert/strict';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { serve } from './server.mjs';
import { cues, shots, duration, captions, out, wpm } from './film.mjs';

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
  // The pace: how a line moves within its time, and never when the next one starts.
  const place = (time) =>
    page.evaluate(async (time) => {
      const film = document.querySelector('#film');
      await new Promise((done) => {
        film.addEventListener('seeked', done, { once: true });
        film.currentTime = time;
      });
      return new DOMMatrix(
        getComputedStyle(document.querySelector('#script')).transform
      ).m42;
    }, time);
  const pace = page.locator('#pace');
  const fits = () =>
    page
      .locator('#script p')
      .evaluateAll((all) => all.map((p) => p.dataset.fit));
  await page.waitForFunction(() => document.querySelector('#pace').value);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(Number(await pace.inputValue()), wpm);
  assert(!(await fits()).some((fit) => fit.includes('over')));
  const starts = cues.slice(1).map((cue) => cue.start + 0.02);
  const middle = (cues[1].start + cues[1].end) / 2;
  const looks = async () => ({
    middle: await place(middle),
    starts: [await place(starts[1]), await place(starts.at(-1))],
  });
  const usual = await looks();
  for (let i = 0; i < 3; i++) await page.click('#faster');
  assert.equal(Number(await pace.inputValue()), wpm + 15);
  const fast = await looks();
  assert(fast.middle < usual.middle - 1, 'A faster pace is further on');
  for (let i = 0; i < 6; i++) await page.click('#slower');
  const slow = await looks();
  assert(slow.middle > usual.middle + 1, 'A slower pace is further back');
  assert((await fits()).some((fit) => fit.includes('over')));
  for (const other of [fast, slow])
    other.starts.forEach((at, i) =>
      assert(Math.abs(at - usual.starts[i]) < 4, 'A line starts on its time')
    );
  await page.reload();
  await page.waitForFunction(
    (value) => document.querySelector('#pace').value === value,
    String(wpm - 15)
  );
  await pace.fill(String(wpm));
  await pace.press('Enter');
  await page.selectOption('#speed', '1.25');
  await page.click('#preview');
  await page.waitForFunction(
    () => document.querySelector('#film').currentTime > 0
  );
  const speed = () => page.locator('#film').evaluate((v) => v.playbackRate);
  assert.equal(await speed(), 1.25);
  assert(await pace.isDisabled());
  await page.click('#stop');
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
  assert.equal(await speed(), 1, 'A take is at full speed');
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
    'Verified review, mic, pre-roll, prompter, pace, tail and voice download for',
    duration,
    'seconds'
  );
} finally {
  await browser?.close();
  server.close();
}

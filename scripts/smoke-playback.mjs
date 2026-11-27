import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const bridge = await readFile(new URL('../src/player-bridge.js', import.meta.url), 'utf8');
const ids = ['BV1B7411m7LV', 'BV1ptxuzjEM7'];
const origin = 'http://127.0.0.1:5173';
const player = 'https://player.bilibili.com';

const fixture = `<!doctype html>
<iframe title="Bilibili player" width="960" height="540" allow="autoplay; fullscreen"></iframe>
<script>
  const ids = ${JSON.stringify(ids)};
  const player = ${JSON.stringify(player)};
  const frame = document.querySelector('iframe');
  let generation = 0;
  let state;
  const send = (kind, value) => frame.contentWindow.postMessage({
    source: 'bili-music-player', kind, value, bvid: ids[generation], generation
  }, player);
  const load = (autoplay) => {
    state = null;
    frame.src = player + '/player.html?bvid=' + ids[generation] + '&danmaku=0&autoplay=' + Number(autoplay);
  };
  frame.addEventListener('load', () => send('hello'));
  addEventListener('message', (event) => {
    const data = event.data;
    if (event.origin !== player || event.source !== frame.contentWindow ||
        data?.source !== 'bili-music-media' || data.bvid !== ids[generation] ||
        data.generation !== generation || data.kind !== 'state') return;
    state = data;
    if (data.ended && generation + 1 < ids.length) {
      generation += 1;
      load(true);
    }
  });
  window.fixture = { send, get generation() { return generation; }, get state() { return state; } };
  load(false);
</script>`;

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage();
  await page.addInitScript({ content: bridge });
  await page.route(origin + '/', (route) => route.fulfill({ contentType: 'text/html', body: fixture }));
  await page.goto(origin + '/');
  const frame = page.frameLocator('iframe');
  await page.waitForFunction(() => window.fixture.state?.ready, null, { timeout: 20_000 });
  await frame.locator('video').first().evaluate((element) => {
    if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return;
    return new Promise((resolve) => element.addEventListener('canplay', resolve, { once: true }));
  }, null, { timeout: 15_000 });
  await frame.getByLabel('播放/暂停', { exact: true }).click();
  await page.waitForFunction(() => window.fixture.state?.currentTime > 0.25 && !window.fixture.state.paused,
    null, { timeout: 15_000 });
  await page.evaluate(() => window.fixture.send('pause'));
  await page.waitForFunction(() => window.fixture.state?.paused === true);
  await page.evaluate(() => window.fixture.send('volume', 0.5));
  await page.waitForFunction(() => window.fixture.state?.volume === 0.5);
  await page.evaluate(() => window.fixture.send('play'));
  await page.waitForFunction(() => window.fixture.state?.paused === false);
  // Seek only in the smoke test so real media ends without waiting for the full video.
  await page.evaluate(() => window.fixture.send('seek', window.fixture.state.duration - 0.8));
  await page.waitForFunction(() => window.fixture.generation === 1, null, { timeout: 15_000 });
  await page.waitForFunction(() => window.fixture.state?.ready, null, { timeout: 20_000 });
  assert.equal(await page.evaluate(() => window.fixture.state.bvid), ids[1]);
  try {
    await page.waitForFunction(() => window.fixture.state?.currentTime > 0.25 && !window.fixture.state.paused,
      null, { timeout: 8_000 });
  } catch (error) {
    throw new Error(`Media ended and advanced to the second Bilibili video, but autoplay did not start: ${JSON.stringify(await page.evaluate(() => window.fixture.state))}`,
      { cause: error });
  }
  console.log('PASS: actual Bilibili playback, bridge pause/volume/play/seek, native ended, queue advance, and second-video autoplay.');
} finally {
  await browser.close();
}

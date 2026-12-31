// Browser smoke test for the built site: serves dist/ locally, opens the three
// pages in headless Chromium at narrow, medium and wide widths, and checks the
// regressions that unit tests cannot see (overflow, controls bar states, fixed
// counter/button widths, broken links, widget errors).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/opt/google/chrome/chrome',
].filter(Boolean);
const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  console.error('smoke: no Chromium/Chrome found; set CHROME_BIN');
  process.exit(1);
}

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.md', 'text/plain; charset=utf-8'],
  ['.json', 'application/json'],
  ['.woff2', 'font/woff2'],
  ['.png', 'image/png'],
  ['.pack', 'application/octet-stream'],
  ['.nojekyll', 'application/octet-stream'],
]);

const server = createServer((req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(DIST, rel));
    if (!file.startsWith(DIST) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME.get(extname(file).toLowerCase()) ?? 'application/octet-stream',
      'content-length': statSync(file).size,
    });
    res.end(readFileSync(file));
  } catch {
    res.writeHead(500);
    res.end('error');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;

const PAGES = [
  { path: '/', active: 'index.html', decks: 2, wip: false },
  { path: '/lessons.html', active: 'lessons.html', decks: 33, wip: false },
  { path: '/playground.html', active: 'playground.html', decks: 0, wip: true },
];
const WIDTHS = [320, 600, 1400];

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const buttonWidths = new Map();
try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    for (const spec of PAGES) {
      await page.goto(origin + spec.path, { waitUntil: 'load' });
      if (spec.decks > 0) {
        await page.waitForFunction(
          (expected) => {
            const els = [...document.querySelectorAll('card-deck')];
            return els.length === expected && els.every((e) => e.player || e.hasAttribute('data-error'));
          },
          spec.decks,
          { timeout: 20000 },
        );
      } else {
        await page.waitForLoadState('load');
      }
      const result = await page.evaluate(
        ({ active, expectedDecks, wantWip }) => {
          const errors = [];
          const fail = (m) => errors.push(m);
          const decks = [...document.querySelectorAll('card-deck')];
          if (decks.length !== expectedDecks) fail(`decks ${decks.length} != ${expectedDecks}`);
          if (decks.some((e) => e.hasAttribute('data-error'))) fail('card-deck data-error present');
          if (decks.some((e) => e.shadowRoot && !e.shadowRoot.querySelector('canvas[role="img"]'))) fail('canvas missing role=img');
          if (document.querySelector('h1')?.textContent !== 'Demoengine') fail('h1 is not Demoengine');
          const de = document.documentElement;
          if (de.scrollWidth > de.clientWidth + 1) fail(`page overflow ${de.scrollWidth} > ${de.clientWidth}`);
          const nav = [...document.querySelectorAll('nav.tabs a')];
          const hrefs = nav.map((a) => a.getAttribute('href'));
          if (hrefs.join(',') !== 'index.html,lessons.html,playground.html') fail(`tabs ${hrefs.join(',')}`);
          const activeTabs = nav.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.getAttribute('href'));
          if (activeTabs.length !== 1 || activeTabs[0] !== active) fail(`active tab ${activeTabs.join(',')}`);
          const credits = [...document.querySelectorAll('.credit')].map((p) => p.textContent);
          if (credits.length !== 3 || !credits.some((t) => t.includes('Iosevka')) || !credits.some((t) => t.includes('MIT License'))) {
            fail(`credits ${credits.length}`);
          }
          if (wantWip && document.querySelector('.wip')?.textContent !== 'Work in progress.') fail('missing WIP message');
          if (!wantWip && document.querySelector('.wip')) fail('unexpected WIP message');
          if (document.querySelectorAll('noscript').length !== 0) fail('noscript fallback found');

          const R = (el) => {
            const b = el.getBoundingClientRect();
            return { x: b.x, y: b.y, w: b.width, right: b.right, bottom: b.bottom };
          };
          const row = (u, v) => u.y < v.bottom && v.y < u.bottom;
          let visible = 0;
          let checkedCounter = false;
          let firstWidths = null;
          for (const e of decks) {
            const sr = e.shadowRoot;
            const bar = sr?.querySelector('.bar');
            if (!bar || bar.hidden || bar.getBoundingClientRect().width === 0) continue;
            visible++;
            const play = sr.querySelector('button[data-act="play"]');
            const step = sr.querySelector('button[data-act="step"]');
            const reset = sr.querySelector('button[data-act="reset"]');
            const progress = sr.querySelector('.progress');
            const count = sr.querySelector('.count');
            const scrub = sr.querySelector('input.scrub');
            const buttons = sr.querySelector('.buttons');
            const b = R(bar);
            const p = R(progress);
            const a = R(play);
            const s = R(step);
            const r = R(reset);
            const style = getComputedStyle(bar);
            const padL = parseFloat(style.paddingLeft) || 0;
            const padR = parseFloat(style.paddingRight) || 0;
            const innerLeft = b.x + padL;
            const innerRight = b.right - padR;
            const inline = row(a, p) && row(p, r) && row(a, r);
            const wrapped = !row(a, p) && row(a, s) && row(s, r) && p.bottom <= a.y + 1;
            const state = inline ? 'inline' : wrapped ? 'wrapped' : 'BAD';
            if (state === 'BAD') fail(`bar state BAD (${e.getAttribute('src') ?? 'inline'})`);
            if (inline) {
              window.__smokeInline = true;
            } else if (wrapped) {
              window.__smokeWrapped = true;
              if (Math.abs(p.w - (b.w - padL - padR)) > 1) fail(`progress not full width ${p.w} vs ${b.w - padL - padR}`);
              if (Math.abs(a.x - innerLeft) > 1) fail(`play not left-aligned ${a.x} vs ${innerLeft}`);
              if (Math.abs(innerRight - r.right) > 1) fail(`reset not right-aligned ${r.right} vs ${innerRight}`);
              if (Math.abs(a.y - s.y) > 1 || Math.abs(a.y - r.y) > 1) fail('wrapped buttons not on one row');
            }
            if (r.right > innerRight + 0.5 || a.x < innerLeft - 0.5) fail(`buttons outside bar ${a.x},${r.right} vs ${innerLeft},${innerRight}`);
            if (bar.scrollWidth > bar.clientWidth + 0.5) fail('bar horizontal overflow');
            if (buttons && buttons.scrollWidth > buttons.clientWidth + 0.5) fail('buttons row overflow');
            if (!checkedCounter) {
              checkedCounter = true;
              firstWidths = [a.w, s.w, r.w];
              const total = e.player?.total ?? 0;
              const prev = count.textContent;
              const measure = () => ({
                count: count.getBoundingClientRect().width,
                scrub: scrub.getBoundingClientRect().width,
                play: play.getBoundingClientRect().width,
                step: step.getBoundingClientRect().width,
                reset: reset.getBoundingClientRect().width,
              });
              count.textContent = `0 / ${total}`;
              const before = measure();
              count.textContent = `${total} / ${total}`;
              const after = measure();
              count.textContent = prev;
              for (const key of Object.keys(before)) {
                if (Math.abs(before[key] - after[key]) > 0.1) {
                  fail(`counter change moved ${key}: ${before[key]} -> ${after[key]}`);
                }
              }
            } else {
              const widths = [a.w, s.w, r.w];
              if (firstWidths && widths.some((w, i) => Math.abs(w - firstWidths[i]) > 0.6)) {
                fail(`button widths differ across widgets: ${widths} vs ${firstWidths}`);
              }
            }
          }
          if (expectedDecks > 0 && visible === 0) fail('no visible controls bar');
          const seenInline = Boolean(window.__smokeInline);
          const seenWrapped = Boolean(window.__smokeWrapped);
          delete window.__smokeInline;
          delete window.__smokeWrapped;
          const state = seenInline && seenWrapped ? 'mixed' : seenInline ? 'inline' : seenWrapped ? 'wrapped' : 'none';
          return { errors, state, visible, firstWidths };
        },
        { active: spec.active, expectedDecks: spec.decks, wantWip: spec.wip },
      );
      assert.deepEqual(result.errors, [], `${spec.path} at ${width}px: ${result.errors.join('; ')}`);
      if (spec.decks > 0 && width === 320) assert.equal(result.state, 'wrapped', `${spec.path} at 320px should wrap`);
      if (spec.decks > 0 && width === 1400) assert.equal(result.state, 'inline', `${spec.path} at 1400px should be inline`);
      if (result.state === 'mixed') assert.fail(`${spec.path} at ${width}px mixes bar states`);
      if (result.firstWidths) {
        const key = spec.path;
        if (!buttonWidths.has(key)) buttonWidths.set(key, new Map());
        buttonWidths.get(key).set(width, result.firstWidths);
      }
      console.log(`smoke: ${spec.path} @${width}px ${result.state}, ${result.visible} visible controls`);
    }
    await page.close();
  }
  // Layout must follow resizes and larger page fonts without overflowing or moving Reset out.
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(origin + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => {
      const els = [...document.querySelectorAll('card-deck')];
      return els.length === 2 && els.every((e) => e.player || e.hasAttribute('data-error'));
    });
    const readBar = () => page.evaluate(() => {
      const e = document.querySelector('card-deck');
      const sr = e.shadowRoot;
      const bar = sr.querySelector('.bar');
      const play = sr.querySelector('button[data-act="play"]');
      const step = sr.querySelector('button[data-act="step"]');
      const reset = sr.querySelector('button[data-act="reset"]');
      const progress = sr.querySelector('.progress');
      const R = (el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, right: b.right, bottom: b.bottom }; };
      const row = (u, v) => u.y < v.bottom && v.y < u.bottom;
      const a = R(play), s = R(step), r = R(reset), p = R(progress), b = R(bar);
      const style = getComputedStyle(bar);
      const innerLeft = b.x + (parseFloat(style.paddingLeft) || 0);
      const innerRight = b.right - (parseFloat(style.paddingRight) || 0);
      const inline = row(a, p) && row(p, r) && row(a, r);
      const wrapped = !row(a, p) && row(a, s) && row(s, r) && p.bottom <= a.y + 1;
      const btns = sr.querySelector('.buttons');
      return {
        state: inline ? 'inline' : wrapped ? 'wrapped' : 'BAD',
        resetInside: r.right <= innerRight + 0.5 && a.x >= innerLeft - 0.5,
        noOverflow: bar.scrollWidth <= bar.clientWidth + 0.5 && btns.scrollWidth <= btns.clientWidth + 0.5,
      };
    });
    assert.equal((await readBar()).state, 'inline', 'resize start inline');
    await page.setViewportSize({ width: 320, height: 900 });
    await page.waitForTimeout(150);
    let m = await readBar();
    assert.equal(m.state, 'wrapped', 'resize to 320 wraps');
    assert.ok(m.resetInside && m.noOverflow, `resize 320 fit ${JSON.stringify(m)}`);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForTimeout(150);
    assert.equal((await readBar()).state, 'inline', 'resize back to 1400 inline');
    await page.setViewportSize({ width: 320, height: 900 });
    await page.waitForTimeout(150);
    await page.evaluate(() => { document.body.style.fontSize = '24px'; });
    await page.waitForTimeout(150);
    m = await readBar();
    assert.ok(m.state === 'wrapped' || m.state === 'inline', `large font state ${JSON.stringify(m)}`);
    assert.ok(m.noOverflow && m.resetInside, `large font fit ${JSON.stringify(m)}`);
    await page.close();
    console.log('smoke: resize and large-font layout ok');
  }
  // Buttons keep their natural width across all viewports and pages.
  const base = buttonWidths.get('/')?.get(1400);
  assert.ok(base, 'missing 1400px baseline widths');
  for (const [page, byWidth] of buttonWidths) {
    for (const [width, widths] of byWidth) {
      assert.deepEqual(
        widths.map((w) => Math.round(w * 100) / 100),
        base.map((w) => Math.round(w * 100) / 100),
        `${page} button widths at ${width}px changed from 1400px baseline`,
      );
    }
  }
  console.log('smoke: ok');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
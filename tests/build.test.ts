import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function runBuild(args: string[]) {
  return spawnSync(process.execPath, ['build.mjs', ...args], { cwd: ROOT, encoding: 'utf8' });
}

function withOut(fn: (out: string) => void): void {
  const out = mkdtempSync(join(tmpdir(), 'demoengine-build-'));
  try {
    fn(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test('--backs ships only the named backs and bakes that list into the bundle', () => {
  withOut((out) => {
    const r = runBuild(['--backs', 'classic-01,chimera-07', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(join(out, 'assets/backs')).sort(), ['chimera-07.svg', 'classic-01.svg']);
    assert.ok(existsSync(join(out, 'cards.js')));
    assert.ok(existsSync(join(out, 'assets/faces.pack')));
    assert.ok(!existsSync(join(out, 'assets/faces')));
    assert.ok(existsSync(join(out, 'assets/licenses/LGPL-3.0.txt')));
    assert.ok(existsSync(join(out, 'assets/fonts/demoengine-mono.woff2')));
    assert.ok(existsSync(join(out, 'assets/licenses/OFL-Iosevka.txt')));
    assert.ok(statSync(join(out, 'assets/fonts/demoengine-mono.woff2')).size > 1000);
    assert.ok(existsSync(join(out, 'index.html')));
    const js = readFileSync(join(out, 'cards.js'), 'utf8');
    assert.ok(js.includes('"classic-01"'));
    assert.ok(js.includes('"chimera-07"'));
    assert.ok(!js.includes('chimera-02'));
  });
});

test('--backs rejects unknown names and writes nothing', () => {
  withOut((out) => {
    const r = runBuild(['--backs', 'classic-01,classic-99', '--out', out]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /classic-99/);
    assert.ok(!existsSync(join(out, 'cards.js')));
  });
});

test('without --backs the build ships every back', () => {
  withOut((out) => {
    const r = runBuild(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const backs = readdirSync(join(out, 'assets/backs'));
    assert.equal(backs.length, 132);
    assert.ok(backs.includes('chimera-104.svg'));
  });
});
test('--out refuses the project, its sources and empty or missing values', () => {
  for (const args of [
    ['--out', '.'],
    ['--out', '..'],
    ['--out', ROOT],
    ['--out', join(ROOT, 'assets')],
    ['--out', join(ROOT, 'src', 'out')],
    ['--out='],
    ['--out', '--backs'],
    ['--out'],
    ['--backs', '--out'],
    ['--backs='],
  ]) {
    const r = runBuild(args);
    assert.notEqual(r.status, 0, args.join(' '));
  }
  // nothing was written into the repo
  assert.ok(existsSync(join(ROOT, 'package.json')));
  assert.ok(!existsSync(join(ROOT, 'cards.js')));
  assert.ok(!existsSync(join(ROOT, 'out')));
});

test('--out keeps unrelated files, and a failed build leaves the previous output alone', () => {
  withOut((out) => {
    writeFileSync(join(out, 'keep.txt'), 'site');
    const first = runBuild(['--out', out]);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'site');
    assert.ok(existsSync(join(out, 'cards.js')));
    assert.ok(existsSync(join(out, 'lessons/count-10h.txt')));
    const built = readFileSync(join(out, 'cards.js'), 'utf8');
    const bad = runBuild(['--backs', 'nosuchback', '--out', out]);
    assert.notEqual(bad.status, 0);
    assert.equal(readFileSync(join(out, 'cards.js'), 'utf8'), built);
    assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'site');
    // a rebuild replaces what the build owns
    const second = runBuild(['--backs', 'classic-01', '--out', out]);
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(readdirSync(join(out, 'assets/backs')), ['classic-01.svg']);
    assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'site');
  });
});

test('the build reads its inputs next to build.mjs whatever the cwd', () => {
  withOut((dir) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'build.mjs'), '--out', 'site', '--backs', 'classic-03'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(dir, 'site/cards.js')));
    assert.ok(existsSync(join(dir, 'site/index.html')));
    assert.ok(existsSync(join(dir, 'site/assets/faces.pack')));
    assert.ok(existsSync(join(dir, 'site/lessons/count-10h.txt')));
  });
});

test('--backs notes when the default back is left out', () => {
  withOut((out) => {
    const r = runBuild(['--backs', 'classic-03', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /classic-01/);
  });
});

test('the repo keeps the original Vector Cards art and the build cuts it for output', () => {
  const face = readFileSync(join(ROOT, 'assets/faces/HEART-1.svg'), 'utf8');
  assert.ok(face.includes('Single Playing Card'), 'assets/faces holds original faces with the panel');
  const manifest = JSON.parse(readFileSync(join(ROOT, 'assets/backs/manifest.json'), 'utf8'));
  assert.equal(manifest.backs.length, 132);
  assert.ok(manifest.backs.some((b: { name: string }) => b.name === 'classic-03'));
  assert.ok(existsSync(join(ROOT, 'assets/backs/PLAYING_CARD_BACKS.svg')));
  assert.ok(existsSync(join(ROOT, 'assets/backs/PLAYING_CARD BACKS-CHIMERA.svg')));
  assert.ok(!existsSync(join(ROOT, 'assets/backs/classic-03.svg')), 'no pre-cut backs in assets');
  withOut((out) => {
    const r = runBuild(['--backs', 'classic-01', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const pack = readFileSync(join(out, 'assets/faces.pack'), 'utf8');
    assert.ok(!pack.includes('Single Playing Card'), 'built face pack is cut');
    assert.equal(pack.split('\0').filter((s) => s.endsWith('.svg')).length, 54);
    assert.ok(readFileSync(join(out, 'LICENSE'), 'utf8').startsWith('MIT License'));
    const back = readFileSync(join(out, 'assets/backs/classic-01.svg'), 'utf8');
    assert.ok(back.includes('viewBox="304.53 264.67 63 88"'));
    assert.ok(!back.includes('Single Playing Card'));
  });
});
test('build output is coloured when colour is forced, plain otherwise', () => {
  withOut((out) => {
    const plain = runBuild(['--out', out]);
    assert.equal(plain.status, 0, plain.stderr);
    assert.ok(plain.stdout.includes('built '));
    assert.ok(!plain.stdout.includes('\x1b['), 'no escapes without a terminal');
    const colored = spawnSync(process.execPath, ['build.mjs', '--out', out], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, FORCE_COLOR: '1' },
    });
    assert.equal(colored.status, 0, colored.stderr);
    assert.match(colored.stdout, /\x1b\[[0-9;]*m/);
    assert.ok(colored.stdout.replace(/\x1b\[[0-9;]*m/g, '').includes('built '));
  });
});

test('the build emits a versioned script bundle, a module bundle and package metadata', () => {
  withOut((out) => {
    const r = runBuild(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const iife = readFileSync(join(out, 'cards.js'), 'utf8');
    const esm = readFileSync(join(out, 'cards.esm.js'), 'utf8');
    assert.ok(iife.startsWith(`/*! demoengine v${pkg.version} */`));
    assert.ok(esm.startsWith(`/*! demoengine v${pkg.version} */`));
    assert.match(esm, /export \{/);
    assert.match(esm, /CardDeckElement/);
    assert.equal(pkg.exports['.'].import, './dist/cards.esm.js');
  });
});

test('--scripts ships only the art the scripts use and compiles them at build time', () => {
  withOut((dir) => {
    const script = join(dir, 'one.txt');
    writeFileSync(script, 'A = deck([up(10h), 5d], at(240, 430), back("classic-01"))\nB = deck([], at(480, 430))\nmove(A, B, 1)\n');
    const out = join(dir, 'site');
    const r = runBuild(['--scripts', script, '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    // the script's classic-01 plus the default back the examples page shows
    assert.deepEqual(readdirSync(join(out, 'assets/backs')).sort(), ['chimera-57.svg', 'classic-01.svg', 'classic-07.svg']);
    assert.ok(!existsSync(join(out, 'assets/backs/chimera-104.svg')));
    // every face always ships in the one static pack
    const parts = readFileSync(join(out, 'assets/faces.pack'), 'utf8').split('\0');
    const faces: string[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) faces.push(parts[i]);
    assert.equal(faces.length, 54);
    assert.ok(faces.includes('HEART-10.svg') && faces.includes('SPADE-2.svg'));
    assert.ok(!existsSync(join(out, 'assets/faces')));
    const bad = join(dir, 'bad.txt');
    writeFileSync(bad, 'A = deck([10h], back("nosuchback"))\n');
    const rb = runBuild(['--scripts', bad, '--out', out]);
    assert.notEqual(rb.status, 0);
    assert.match(rb.stderr, /nosuchback/);
    const both = runBuild(['--scripts', script, '--backs', 'classic-01', '--out', out]);
    assert.notEqual(both.status, 0);
  });
});
test('a rebuild removes the old individual faces directory', () => {
  withOut((out) => {
    mkdirSync(join(out, 'assets/faces'), { recursive: true });
    writeFileSync(join(out, 'assets/faces/HEART-1.svg'), '<svg/>');
    const r = runBuild(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!existsSync(join(out, 'assets/faces')));
    assert.ok(existsSync(join(out, 'assets/faces.pack')));
  });
});

test('a default build succeeds with a broken lesson and reports its error after building', () => {
  const bad = join(ROOT, 'lessons', '__broken-test.txt');
  writeFileSync(bad, 'A = deck([10h)\n');
  try {
    withOut((out) => {
      const r = runBuild(['--out', out]);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(existsSync(join(out, 'cards.js')));
      assert.ok(existsSync(join(out, 'index.html')));
      const outAt = r.stdout.indexOf('built ');
      assert.ok(outAt >= 0, r.stdout);
      assert.match(r.stderr, /script errors \(\d+\):/);
      assert.match(r.stderr, /lessons\/__broken-test\.txt: line 1:/);
    });
  } finally {
    rmSync(bad, { force: true });
  }
});

test('the landing Examples page shows only count-depth.txt and decode.txt with description and code beside each demo', () => {
  withOut((out) => {
    const r = runBuild(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    assert.ok(!html.includes('<!--EXAMPLES-->'), 'marker is substituted');
    assert.ok(html.includes('<p>Demoengine is a card choreography player for web pages.</p>'), 'landing intro sentence');
    assert.ok(html.includes('When the <code>controls</code> attribute is present, the element provides Play/Replay, Step, Reset, a step counter and a scrub slider.'), 'landing intro description');
    assert.ok(html.includes('<a href="https://github.com/Ramashvili/Demoengine">Source code</a>'), 'landing GitHub link');
    assert.ok(!html.includes('Fallback for browsers without JavaScript'), 'no no-JavaScript fallback blocks');
    const names = ['count-depth.txt', 'decode.txt'];
    const srcs = [...html.matchAll(/<card-deck src="lessons\/([^"]+)" controls><\/card-deck>/g)].map((m) => m[1]);
    assert.deepEqual(srcs, names, 'only count-depth.txt and decode.txt appear in sorted order');
    assert.ok(!html.includes('lessons/foo.txt'), 'other lesson scripts are not listed as examples');
    assert.equal([...html.matchAll(/<div class="entry">/g)].length, names.length, 'one entry per example script');
    assert.equal([...html.matchAll(/<pre class="script">/g)].length, names.length, 'one code block per example script');
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    for (const name of names) {
      const src = readFileSync(join(ROOT, 'lessons', name), 'utf8');
      let caption = '';
      for (const line of src.split(/\r?\n/)) {
        if (line.trim() === '' && caption === '') continue;
        if (!line.startsWith('#')) break;
        caption += `${caption ? ' ' : ''}${line.replace(/^#\s?/, '').trim()}`;
      }
      const heading = `<h2>lessons/${name}</h2>`;
      const desc = caption ? `<p class="desc">${caption}</p>` : '';
      const pre = `<pre class="script"><code>${esc(src)}</code></pre>`;
      assert.ok(html.includes(heading), `heading for ${name}`);
      if (desc) {
        assert.ok(html.includes(desc), `description for ${name}`);
        assert.ok(html.indexOf(heading) < html.indexOf(desc), `heading comes before description for ${name}`);
        assert.ok(html.indexOf(desc) < html.indexOf(pre), `description comes before code for ${name}`);
      }
      assert.ok(html.indexOf(heading) < html.indexOf(pre), `heading comes before code for ${name}`);
      assert.ok(html.includes(pre), `code block for ${name}`);
    }
    assert.ok(!existsSync(join(out, 'examples.html')), 'old examples.html is stale and removed');
    const playground = readFileSync(join(out, 'playground.html'), 'utf8');
    assert.ok(playground.includes('🏗️ under construction'), 'Playground is a work-in-progress placeholder');
    assert.ok(playground.includes('lessons.html'));
    assert.ok(playground.includes('index.html'));
    assert.ok(!playground.includes('<card-deck'), 'no demos or scripts on Playground');
    assert.ok(!playground.includes('<pre class="script">'), 'no script code on Playground');
    assert.ok(!playground.includes('<noscript>'), 'no no-JavaScript fallback on Playground');
  });
});

test('the build turns lessons/lessons.md into a playable lessons page', () => {
  withOut((out) => {
    const r = runBuild(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const html = readFileSync(join(out, 'lessons.html'), 'utf8');
    const md = readFileSync(join(ROOT, 'lessons/lessons.md'), 'utf8');
    const blocks = [...md.matchAll(/^```\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
    assert.ok(blocks.length >= 18, `found ${blocks.length} examples`);
    assert.equal([...html.matchAll(/<card-deck controls>/g)].length, blocks.length);
    for (const b of blocks) assert.ok(html.includes(b), 'each lesson example is embedded verbatim');
    assert.ok(html.includes('<table>'), 'the call table is rendered');
    assert.equal([...html.matchAll(/<div class="entry">/g)].length, blocks.length, 'one row per lesson example');
    assert.equal([...html.matchAll(/<pre class="script">/g)].length, blocks.length, 'every script code block is visible');
    assert.equal(
      [...html.matchAll(/Fallback for browsers without JavaScript/g)].length,
      0,
      'lessons need no no-JavaScript fallback code blocks',
    );
    assert.match(html, /<div class="side"><p>[\s\S]*?<pre class="script">/, 'lesson description comes before its code block');
    assert.ok(!html.includes('<details'), 'no collapsed script details');
    assert.ok(html.includes('<h2>12. Cards land a little tilted</h2>'));
    assert.ok(html.includes('Iosevka'));
    assert.ok(html.includes('assets/licenses/OFL-Iosevka.txt'));
    assert.ok(html.includes('&lt;='), 'code in prose is escaped');
    assert.ok(!html.includes('<!--LESSONS-->'));
    for (const page of ['index.html', 'lessons.html', 'playground.html']) {
      const h = readFileSync(join(out, page), 'utf8');
      assert.match(h, /<h1>Demoengine<\/h1>/);
      const nav = h.match(/<nav class="tabs" aria-label="Site pages">[\s\S]*?<\/nav>/)?.[0] ?? '';
      assert.ok(nav, `${page}: tabs nav`);
      assert.match(nav, new RegExp(`<a href="${page}" aria-current="page">`));
      assert.equal([...nav.matchAll(/aria-current="page"/g)].length, 1, page);
      assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['index.html', 'lessons.html', 'playground.html'], page);
      assert.ok(h.includes('<p class="credit">Card art inside animations:') && h.includes('<p class="credit credit-type">Typeface inside animations:'), page);
      assert.ok(h.includes('<p class="credit">Demoengine code and this website by Aldin npub19r5davsh6rw0673fzmt9mexazv46hgvmr0nt5pqxkan7gngvu5ysqzngl0: <a href="LICENSE">MIT License</a> · <a href="https://github.com/Ramashvili/Demoengine">source on GitHub</a></p>'), page);
      assert.match(h, /<script src="theme\.js"><\/script>/);
      assert.ok(h.includes('Iosevka'));
    }
    assert.match(readFileSync(join(out, 'theme.js'), 'utf8'), /demoengine-theme/);
  });
});

test('built pages have no broken local links and ship the required files', () => {
  withOut((out) => {
    const r = runBuild(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const pages = ['index.html', 'lessons.html', 'playground.html'];
    const missing: string[] = [];
    for (const page of pages) {
      const html = readFileSync(join(out, page), 'utf8');
      for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
        const ref = m[1];
        if (ref.startsWith('http:') || ref.startsWith('https:') || ref.startsWith('data:') || ref.startsWith('#')) continue;
        const target = ref.split('#')[0];
        if (!target) continue;
        if (!existsSync(join(out, target))) missing.push(`${page}: ${ref}`);
      }
    }
    assert.deepEqual(missing, []);
    for (const need of ['cards.js', 'cards.esm.js', 'LICENSE', 'theme.js', 'assets/faces.pack', 'assets/fonts/demoengine-mono.woff2', 'assets/licenses/OFL-Iosevka.txt', 'lessons/lessons.md']) {
      assert.ok(existsSync(join(out, need)), `missing dist/${need}`);
    }
    assert.equal(existsSync(join(out, 'examples.html')), false, 'stale examples.html');
  });
});

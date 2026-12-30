import { build } from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cutBackSvg, cutFaceSvg } from './scripts/cut-cards.mjs';

// Inputs are read next to this script, so the build can run from any cwd.
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const VERSION = String(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? '0.0.0');

function colors(stream) {
  const on = !('NO_COLOR' in process.env) && (Boolean(stream.isTTY) || ('FORCE_COLOR' in process.env && process.env.FORCE_COLOR !== '0'));
  const wrap = (code) => (s) => (on ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return { red: wrap('31'), green: wrap('32'), yellow: wrap('33'), cyan: wrap('36'), dim: wrap('2'), bold: wrap('1') };
}
const stdoutColors = colors(process.stdout);
const stderrColors = colors(process.stderr);

function fail(msg) {
  console.error(`${stderrColors.bold(stderrColors.red('error:'))} ${msg}`);
  process.exit(2);
}

let outArg = 'dist';
let requested = null;
let scriptPaths = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--backs') {
    requested = args[++i];
    if (!requested || requested.startsWith('--')) fail('--backs needs a comma-separated list of back names');
  } else if (a.startsWith('--backs=')) {
    requested = a.slice(8);
    if (!requested) fail('--backs needs a comma-separated list of back names');
  } else if (a === '--scripts') {
    scriptPaths = args[++i];
    if (!scriptPaths || scriptPaths.startsWith('--')) fail('--scripts needs a comma-separated list of script files or directories');
  } else if (a.startsWith('--scripts=')) {
    scriptPaths = a.slice(10);
    if (!scriptPaths) fail('--scripts needs a comma-separated list of script files or directories');
  } else if (a === '--out') {
    outArg = args[++i];
    if (!outArg || outArg.startsWith('--')) fail('--out needs a directory');
  } else if (a.startsWith('--out=')) {
    outArg = a.slice(6);
    if (!outArg) fail('--out needs a directory');
  } else {
    fail(`unknown option '${a}'`);
  }
}
if (requested !== null && scriptPaths !== null) fail('give either --backs or --scripts, not both');

for (const need of ['src/main.ts', 'src/index.ts', 'assets/faces', 'assets/backs', 'assets/backs/manifest.json', 'assets/fonts', 'assets/licenses', 'lessons/lessons.md', 'page/playground.html', 'page/lessons.template.html', 'page/examples.template.html']) {
  if (!existsSync(join(ROOT, need))) fail(`missing input '${need}' next to build.mjs`);
}
/** Scripts shown on the examples page, in page order. */
const EXAMPLE_SCRIPTS = ['count-depth.txt', 'decode.txt'];
for (const name of EXAMPLE_SCRIPTS) {
  if (!existsSync(join(ROOT, 'lessons', name))) fail(`missing example script 'lessons/${name}'`);
}

/** The example scripts in lessons/lessons.md: every fenced block is a whole script. */
function docBlocks(md) {
  const blocks = [];
  let cur = null;
  for (const line of md.split(/\r?\n/)) {
    if (cur !== null) {
      if (line === '```') { blocks.push(cur.join('\n')); cur = null; } else cur.push(line);
    } else if (line === '```') cur = [];
  }
  return blocks;
}

function mdInline(s) {
  const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/**
 * Render lessons/lessons.md as HTML: intro prose, then each entry as a two-column
 * row (a wide playable <card-deck> on the left; its script shown as a code block
 * and the explaining prose on the right), then tables and closing prose full width.
 */
function lessonsDocPage(md) {
  const out = [];
  const lines = md.split(/\r?\n/);
  let inCode = false;
  let code = [];
  let para = [];
  let entry = null;
  let open = false;
  const flushPara = () => {
    if (!para.length) return;
    const html = `<p>${mdInline(para.join(' '))}</p>`;
    para = [];
    if (entry) entry.prose.push(html);
    else out.push(html);
  };
  const emitEntry = () => {
    if (!entry) return;
    out.push(
      `<div class="entry"><div class="demo"><card-deck controls><script type="text/carddeck">\n${entry.script}\n</script></card-deck></div>` +
        `<div class="side">${entry.prose.join('\n')}\n<pre class="script"><code>${entry.escaped}</code></pre></div></div>`,
    );
    entry = null;
  };
  const openSection = () => {
    if (!open) { out.push('<section>'); open = true; }
  };
  const closeSection = () => {
    flushPara();
    emitEntry();
    if (open) { out.push('</section>'); open = false; }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inCode) {
      if (line === '```') {
        inCode = false;
        const script = code.join('\n');
        code = [];
        emitEntry();
        entry = {
          script,
          escaped: script.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
          prose: [],
        };
        openSection();
      } else code.push(line);
      continue;
    }
    if (line === '```') { flushPara(); inCode = true; code = []; continue; }
    if (line.startsWith('# ')) continue;
    if (line.startsWith('## ')) {
      closeSection();
      openSection();
      out.push(`<h2>${mdInline(line.slice(3))}</h2>`);
      continue;
    }
    if (line.startsWith('|')) {
      flushPara();
      emitEntry();
      openSection();
      const row = (l) => l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const header = row(line);
      if (i + 1 < lines.length && /^\|[-\s|]+\|$/.test(lines[i + 1])) i++;
      const rows = [];
      while (i + 1 < lines.length && lines[i + 1].startsWith('|')) rows.push(row(lines[++i]));
      out.push(
        '<table><thead><tr>' + header.map((c) => `<th>${mdInline(c)}</th>`).join('') + '</tr></thead><tbody>' +
          rows.map((r) => '<tr>' + r.map((c) => `<td>${mdInline(c)}</td>`).join('') + '</tr>').join('') +
          '</tbody></table>',
      );
      continue;
    }
    if (line.trim() === '') { flushPara(); continue; }
    para.push(line.trim());
  }
  closeSection();
  return out.join('\n');
}

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A lesson's caption is its leading `#` comment block (one line), else ''. */
function lessonCaption(src) {
  const lines = [];
  for (const line of src.split(/\r?\n/)) {
    if (line.trim() === '') {
      if (lines.length === 0) continue;
      break;
    }
    if (!line.startsWith('#')) break;
    lines.push(line.replace(/^#\s?/, '').trim());
  }
  return lines.join(' ').trim();
}

/**
 * The examples page's entries: the scripts listed in EXAMPLE_SCRIPTS. Each has
 * an <h2> heading (the lesson path), its demo on the left and, on the right,
 * its description (the leading `#` comment block) above the script as a code block.
 */
function exampleFigures() {
  const dir = join(ROOT, 'lessons');
  return EXAMPLE_SCRIPTS
    .map((name) => {
      const source = readFileSync(join(dir, name), 'utf8');
      const caption = lessonCaption(source);
      const path = escHtml(`lessons/${name}`);
      const desc = caption ? `      <p class="desc">${escHtml(caption)}</p>\n` : '';
      return `  <section>\n  <h2>${path}</h2>\n  <div class="entry">\n    <div class="demo"><card-deck src="lessons/${escHtml(name)}" controls></card-deck></div>\n    <div class="side">\n${desc}      <pre class="script"><code>${escHtml(source)}</code></pre>\n    </div>\n  </div>\n  </section>`;
    })
    .join('\n');
}

const lessonsText = readFileSync(join(ROOT, 'lessons/lessons.md'), 'utf8');
const blocks = docBlocks(lessonsText);

const out = resolve(process.cwd(), outArg);
const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);

// The build replaces only the files it owns (`OWNED` below) inside --out, so a
// site directory keeps the rest of its files. These guards still refuse a --out
// that would write into the project's sources, over the project root, cwd, home
// or root itself.
const sources = ['src', 'assets', 'lessons', 'page', 'tests', 'scripts', 'node_modules', '.git'].map((d) => join(ROOT, d));
const keep = [ROOT, process.cwd(), resolve(process.env.HOME ?? '/'), '/'];
if (keep.some((p) => within(p, out))) fail(`--out '${outArg}' would write over '${p}'`);
if (sources.some((p) => within(out, p))) fail(`--out '${outArg}' is inside the project sources`);

const backManifest = JSON.parse(readFileSync(join(ROOT, 'assets/backs/manifest.json'), 'utf8'));
if (!Array.isArray(backManifest.backs)) fail('assets/backs/manifest.json must have a backs array');
const backSpecs = new Map();
for (const spec of backManifest.backs) {
  if (!spec || typeof spec.name !== 'string' || typeof spec.sheet !== 'string' || typeof spec.id !== 'string' || typeof spec.viewBox !== 'string') {
    fail('assets/backs/manifest.json has a malformed back entry');
  }
  backSpecs.set(spec.name, spec);
}
const allBacks = [...backSpecs.keys()].sort();

// All 54 faces always ship together in one static pack (null-separated name/text
// pairs), so brotli sees every SVG at once and the pack is the same for every
// site; the widget still loads only the faces its script draws.
const faceNames = readdirSync(join(ROOT, 'assets/faces')).filter((f) => f.endsWith('.svg')).sort();
const facesPack = faceNames
  .map((name) => {
    const original = readFileSync(join(ROOT, 'assets/faces', name), 'utf8');
    const svg = cutFaceSvg(original);
    if (svg === null) fail(`face '${name}' has no card panel; assets/faces must hold the original Vector Cards SVGs`);
    if (svg.includes('\0')) fail(`face '${name}' contains a NUL byte`);
    return `${name}\0${svg}\0`;
  })
  .join('');

let backs = allBacks;
if (scriptPaths !== null) {
  // Ship only the backs the given scripts use (and the examples page scripts).
  // Each script is compiled here so mistakes show up at build time instead of
  // on the page.
  const { compileScript, usedArt } = await import('./src/interp.ts');
  const files = [];
  for (const given of scriptPaths.split(',').map((s) => s.trim()).filter(Boolean)) {
    const abs = resolve(process.cwd(), given);
    if (!existsSync(abs)) fail(`no such script '${given}'`);
    if (statSync(abs).isDirectory()) {
      for (const n of readdirSync(abs).sort()) if (n.endsWith('.txt')) files.push(join(abs, n));
    } else {
      files.push(abs);
    }
  }
  if (files.length === 0) fail('--scripts found no scripts');
  const needBacks = new Set();
  const collectArt = (source, label) => {
    let prog;
    try {
      prog = compileScript(source, { backs: allBacks });
    } catch (e) {
      fail(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
    for (const b of usedArt(prog).backs) needBacks.add(b);
  };
  for (const f of files) collectArt(readFileSync(f, 'utf8'), f);
  for (const block of blocks) collectArt(block, 'lessons/lessons.md example');
  backs = [...needBacks].sort();
} else if (requested !== null) {
  const names = [...new Set(requested.split(',').map((s) => s.trim()).filter(Boolean))].sort();
  if (names.length === 0) fail('--backs needs at least one name');
  const unknown = names.filter((n) => !allBacks.includes(n));
  if (unknown.length) fail(`unknown back${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}`);
  backs = names;
  if (!backs.includes('classic-01')) {
    console.error(stderrColors.yellow("note: the default back 'classic-01' is not included; a script that calls no back() will fail to compile"));
  }
}

/** Compile every shipped script and return labelled error messages; never throws. */
async function scriptErrors() {
  const { compileScript } = await import('./src/interp.ts');
  const errors = [];
  const check = (label, source) => {
    try {
      compileScript(source, { backs: allBacks });
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const lessonsDir = join(ROOT, 'lessons');
  for (const name of readdirSync(lessonsDir).filter((n) => n.endsWith('.txt')).sort()) {
    check(`lessons/${name}`, readFileSync(join(lessonsDir, name), 'utf8'));
  }
  blocks.forEach((source, i) => check(`lessons/lessons.md example ${i + 1}`, source));
  const indexHtml = readFileSync(join(ROOT, 'page/playground.html'), 'utf8');
  const inline = /<script\b[^>]*type=["']text\/carddeck["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  let n = 0;
  while ((m = inline.exec(indexHtml))) check(`page/playground.html inline script ${++n}`, m[1]);
  return errors;
}

// Build into a staging directory beside --out and move the finished files in.
// A failed build leaves the previous output untouched and nothing half-written.
const stage = join(dirname(out), `.${basename(out)}.building-${process.pid}`);
const OWNED = ['cards.js', 'cards.esm.js', 'LICENSE', 'index.html', 'lessons.html', 'playground.html', 'theme.js', 'assets/faces.pack', 'assets/backs', 'assets/fonts', 'assets/licenses', 'lessons'];
const STALE = ['assets/faces', 'examples.html'];

try {
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(join(stage, 'assets', 'backs'), { recursive: true });

  const shared = {
    bundle: true,
    target: 'es2020',
    define: { __BACK_NAMES__: JSON.stringify(backs) },
    banner: { js: `/*! demoengine v${VERSION} */` },
  };
  // Script-tag bundle (registers <card-deck>) and module bundle (same, plus exports).
  await build({ ...shared, entryPoints: [join(ROOT, 'src/main.ts')], format: 'iife', outfile: join(stage, 'cards.js') });
  await build({ ...shared, entryPoints: [join(ROOT, 'src/index.ts')], format: 'esm', outfile: join(stage, 'cards.esm.js') });

  writeFileSync(join(stage, 'assets', 'faces.pack'), facesPack, 'utf8');
  cpSync(join(ROOT, 'assets/fonts'), join(stage, 'assets/fonts'), { recursive: true });
  cpSync(join(ROOT, 'assets/licenses'), join(stage, 'assets/licenses'), { recursive: true });
  const sheetCache = new Map();
  for (const b of backs) {
    const spec = backSpecs.get(b);
    if (!spec) fail(`unknown back '${b}'`);
    let sheet = sheetCache.get(spec.sheet);
    if (sheet === undefined) {
      const path = join(ROOT, 'assets/backs', spec.sheet);
      if (!existsSync(path)) fail(`back '${b}': missing sheet 'assets/backs/${spec.sheet}'`);
      sheet = readFileSync(path, 'utf8');
      sheetCache.set(spec.sheet, sheet);
    }
    writeFileSync(join(stage, 'assets/backs', `${b}.svg`), cutBackSvg(sheet, spec, b));
  }
  cpSync(join(ROOT, 'lessons'), join(stage, 'lessons'), { recursive: true });
  writeFileSync(join(stage, 'playground.html'), readFileSync(join(ROOT, 'page/playground.html'), 'utf8'));
  const lessonsTemplate = readFileSync(join(ROOT, 'page/lessons.template.html'), 'utf8');
  if (!lessonsTemplate.includes('<!--LESSONS-->')) fail('page/lessons.template.html is missing the <!--LESSONS--> marker');
  writeFileSync(join(stage, 'lessons.html'), lessonsTemplate.replace('<!--LESSONS-->', lessonsDocPage(lessonsText)));
  const examplesTemplate = readFileSync(join(ROOT, 'page/examples.template.html'), 'utf8');
  if (!examplesTemplate.includes('<!--EXAMPLES-->')) fail('page/examples.template.html is missing the <!--EXAMPLES--> marker');
  writeFileSync(join(stage, 'index.html'), examplesTemplate.replace('<!--EXAMPLES-->', exampleFigures()));
  copyFileSync(join(ROOT, 'page/theme.js'), join(stage, 'theme.js'));
  copyFileSync(join(ROOT, 'LICENSE'), join(stage, 'LICENSE'));

  mkdirSync(out, { recursive: true });
  for (const rel of OWNED) {
    const target = join(out, ...rel.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    rmSync(target, { recursive: true, force: true });
    renameSync(join(stage, ...rel.split('/')), target);
  }
  for (const rel of STALE) rmSync(join(out, ...rel.split('/')), { recursive: true, force: true });
  const c = stdoutColors;
  const e = stderrColors;
  const facesText = `${c.cyan(faceNames.length)} ${c.dim(faceNames.length === 1 ? 'face' : 'faces')}`;
  const backsText = `${c.cyan(backs.length)} ${c.dim(`back${backs.length === 1 ? '' : 's'}`)} ${c.dim('shipped')}`;
  console.log(`${c.green(c.bold('built'))} ${c.cyan(join(out, 'cards.js'))} ${c.dim('and')} ${c.cyan('cards.esm.js')} ${c.dim('(')}${facesText}${c.dim(',')} ${backsText}${c.dim(')')}`);
  const errors = await scriptErrors();
  if (errors.length > 0) {
    console.error(e.bold(e.red(`script errors (${errors.length}):`)));
    for (const err of errors) {
      const cut = err.indexOf(': ');
      const label = cut >= 0 ? err.slice(0, cut) : err;
      const rest = cut >= 0 ? err.slice(cut + 2) : '';
      console.error(`  ${e.cyan(label)}${cut >= 0 ? e.dim(': ') : ''}${rest ? e.red(rest) : ''}`);
    }
  }
} catch (exc) {
  console.error(`${stderrColors.bold(stderrColors.red('error:'))} ${exc instanceof Error ? exc.message : String(exc)}`);
  process.exitCode = 1;
} finally {
  rmSync(stage, { recursive: true, force: true });
}
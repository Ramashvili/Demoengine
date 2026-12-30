import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cutBackSvg, cutFaceSvg } from '../scripts/cut-cards.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('cutFaceSvg cuts only the extra panel drawing and is idempotent', () => {
  const face = readFileSync(join(ROOT, 'assets/faces/HEART-1.svg'), 'utf8');
  assert.ok(face.includes('Single Playing Card'));
  const cut = cutFaceSvg(face);
  assert.ok(cut && cut.length < face.length);
  assert.ok(!cut.includes('Single Playing Card'));
  assert.ok(cut.includes('<svg'));
  assert.equal(cutFaceSvg(cut), null, 'already-cut art has no panel');
});

test('cutBackSvg cuts tiles from the original sheets with only needed defs', () => {
  const { backs } = JSON.parse(readFileSync(join(ROOT, 'assets/backs/manifest.json'), 'utf8'));
  const sheets = new Map<string, string>();
  for (const spec of backs as { name: string; sheet: string; id: string; viewBox: string }[]) {
    let sheet = sheets.get(spec.sheet);
    if (sheet === undefined) {
      sheet = readFileSync(join(ROOT, 'assets/backs', spec.sheet), 'utf8');
      sheets.set(spec.sheet, sheet);
    }
    const out = cutBackSvg(sheet, spec, spec.name);
    assert.ok(out.startsWith('<svg'), spec.name);
    assert.ok(out.includes(`viewBox="${spec.viewBox}"`), spec.name);
    assert.ok(out.includes(`id="${spec.id}"`), spec.name);
    assert.ok(!out.includes('Single Playing Card'), spec.name);
    assert.ok(out.length < sheet.length / 5, `${spec.name}: cut is small (${out.length})`);
    assert.ok(out.includes('</svg>'), spec.name);
  }
  const start = backs[0];
  const sheet = readFileSync(join(ROOT, 'assets/backs', start.sheet), 'utf8');
  assert.throws(() => cutBackSvg(sheet, { ...start, id: 'no-such-group' }, 'bad'), /not a top-level element/);
});

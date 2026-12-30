// Card cutting: derive the small card art a site ships from the original
// Vector Playing Cards sheets in assets/.
//
// The originals stay untouched in assets/: the face SVGs keep the licence panel
// drawing outside the card viewBox, and the two back sheets keep every tile.
// Cutting happens in memory during the build:
//   cutFaceSvg(text)  removes the extra panel drawing outside the face card
//                     (the card itself and all licence metadata stay as they are)
//   cutBackSvg(...)   cuts one back tile out of a back sheet, keeping only the
//                     <defs> entries that tile references
// The licence text and credits live in assets/licenses/ and ship with the site.

/** Text printed on the extra panel outside the face card viewBox. */
const FACE_PANEL_TEXT = 'Single Playing Card';

/**
 * Spans [start, end) of every element child of a root <svg> body, found by
 * walking tags and tracking nesting depth (quoted attribute values may hold
 * '>'). Comments, CDATA and processing instructions are skipped.
 */
function directChildren(xml) {
  const tag =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_:][-\w:.]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const out = [];
  let depth = 0;
  let start = -1;
  let openTag = '';
  let m;
  while ((m = tag.exec(xml))) {
    const [whole, closing, name, , selfClose] = m;
    if (name === undefined) continue; // comment, CDATA or PI
    if (closing) {
      depth--;
      if (depth < 0) throw new Error('malformed SVG: closing tag outside an element');
      if (depth === 0) out.push({ start, end: m.index + whole.length, tag: name, openTag });
    } else if (selfClose) {
      if (depth === 0) out.push({ start: m.index, end: m.index + whole.length, tag: name, openTag: whole });
    } else {
      if (depth === 0) {
        start = m.index;
        openTag = whole;
      }
      depth++;
    }
  }
  if (depth !== 0) throw new Error('malformed SVG: unclosed element');
  return out;
}

/** Every element span inside an XML fragment, nested ones included. */
function allElementSpans(xml) {
  const tag =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_:][-\w:.]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const out = [];
  const stack = [];
  let m;
  while ((m = tag.exec(xml))) {
    const [whole, closing, name, , selfClose] = m;
    if (name === undefined) continue;
    if (closing) {
      const open = stack.pop();
      if (!open) throw new Error('malformed SVG: closing tag outside an element');
      out.push({ start: open.start, end: m.index + whole.length, tag: open.tag, openTag: open.openTag });
    } else if (selfClose) {
      out.push({ start: m.index, end: m.index + whole.length, tag: name, openTag: whole });
    } else {
      stack.push({ start: m.index, tag: name, openTag: whole });
    }
  }
  if (stack.length > 0) throw new Error('malformed SVG: unclosed element');
  return out;
}

function attr(openTag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(openTag);
  return m ? m[1] : null;
}

function svgBody(sheet) {
  const open = /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(sheet);
  if (!open) throw new Error('malformed SVG: no root <svg>');
  const close = sheet.lastIndexOf('</svg>');
  if (close < open.index + open[0].length) throw new Error('malformed SVG: no closing </svg>');
  const bodyStart = open.index + open[0].length;
  return { openTag: open[0], body: sheet.slice(bodyStart, close), bodyStart };
}

/**
 * Cut the extra licence-panel drawing out of one original face SVG.
 * Returns the cut SVG text, or null when the panel is not present.
 */
export function cutFaceSvg(text) {
  const { body, bodyStart } = svgBody(text);
  const children = directChildren(body);
  const hits = children.filter((s) => body.slice(s.start, s.end).includes(FACE_PANEL_TEXT));
  if (hits.length === 0) return null;
  if (hits.length > 1) throw new Error('more than one element holds the card panel text');
  const [s] = hits;
  // Take the indentation of the opening line and the newline after the block too.
  let start = s.start;
  while (start > 0 && body[start - 1] !== '\n') start--;
  if (body.slice(start, s.start).trim() !== '') start = s.start;
  let end = s.end;
  if (body[end] === '\n') end++;
  const out = text.slice(0, bodyStart + start) + text.slice(bodyStart + end);
  if (out.includes(FACE_PANEL_TEXT)) throw new Error('card panel is still present after cutting');
  return out;
}

function refsFrom(text) {
  const ids = [];
  const re = /(?:xlink:href|href)\s*=\s*["']#([^"']+)["']|url\(\s*#([^)\s"']+)\s*\)/g;
  let m;
  while ((m = re.exec(text))) ids.push(m[1] ?? m[2]);
  return ids;
}

function compact(text) {
  // Whitespace between tags carries no meaning in these graphics.
  return text.replace(/>\s+</g, '><').replace(/\s+$/g, '').replace(/^\s+/g, '');
}

/**
 * Cut one back tile out of a back sheet. `spec` is a manifest entry
 * `{ sheet, id, viewBox }`; `name` is used only in error messages.
 */
export function cutBackSvg(sheet, spec, name = spec.id) {
  const { openTag, body } = svgBody(sheet);
  const root = directChildren(body);
  const defs = root.find((c) => c.tag === 'defs');
  if (!defs) throw new Error(`back '${name}': back sheet has no <defs>`);
  const defsOpenEnd = defs.start + defs.openTag.length;
  const defsInner = body.slice(defsOpenEnd, defs.end - '</defs>'.length);
  const defSpans = allElementSpans(defsInner);
  const defsById = new Map();
  for (const s of defSpans) {
    const id = attr(s.openTag, 'id');
    if (id) defsById.set(id, s);
  }
  const tile = root.find((c) => attr(c.openTag, 'id') === spec.id);
  if (!tile) throw new Error(`back '${name}': group '${spec.id}' is not a top-level element of ${spec.sheet}`);
  const tileText = body.slice(tile.start, tile.end);

  // Closure of referenced defs. A referenced element nested inside a kept def is
  // already satisfied by its ancestor; a referenced nested element whose ancestor
  // is not kept is lifted to the top level of the cut's <defs>.
  let kept = [];
  const missing = new Set();
  const queue = [...refsFrom(tileText)];
  const seen = new Set();
  while (queue.length > 0) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const s = defsById.get(id);
    if (!s) {
      missing.add(id);
      continue;
    }
    if (kept.some((k) => k.start <= s.start && s.end <= k.end)) continue;
    kept = kept.filter((k) => !(s.start <= k.start && k.end <= s.end));
    kept.push(s);
    queue.push(...refsFrom(defsInner.slice(s.start, s.end)));
  }
  if (missing.size > 0) {
    throw new Error(`back '${name}': unresolved references ${[...missing].sort().join(', ')}`);
  }
  kept.sort((a, b) => a.start - b.start);
  const keptDefs = kept.map((s) => compact(defsInner.slice(s.start, s.end))).join('');
  const content = keptDefs + compact(tileText);

  // Carry only the namespace declarations the cut content actually uses.
  const ns = new Map();
  for (const m of openTag.matchAll(/\bxmlns(?::([\w-]+))?\s*=\s*"([^"]*)"/g)) ns.set(m[1] ?? '', m[2]);
  const used = new Set(['']);
  for (const m of content.matchAll(/\b([A-Za-z_][\w.-]*):[A-Za-z_]/g)) used.add(m[1]);
  const nsAttrs = [...used]
    .filter((p) => ns.has(p))
    .map((p) => (p ? ` xmlns:${p}="${ns.get(p)}"` : ` xmlns="${ns.get('')}"`))
    .join('');

  const vb = spec.viewBox;
  const [, , w, h] = vb.split(/\s+/);
  if (!w || !h) throw new Error(`back '${name}': bad viewBox '${vb}'`);
  const out = `<svg${nsAttrs} viewBox="${vb}" width="${w}" height="${h}">${keptDefs ? `<defs>${keptDefs}</defs>` : ''}${compact(tileText)}</svg>\n`;
  if (out.includes(FACE_PANEL_TEXT)) throw new Error(`back '${name}': unexpected panel text in back`);
  return out;
}
// Module entry: registers the element and exports the library surface, with the
// default asset base resolved next to this file. The script-tag entry (main.ts)
// is the same element without exports.

import { CardDeckElement, setDefaultAssetsBase } from './element.ts';
import { applyOp, compileScript, usedArt } from './interp.ts';
import { ScriptError } from './script.ts';
import { Player } from './player.ts';

export { CardDeckElement, Player, ScriptError, applyOp, compileScript, setDefaultAssetsBase, usedArt };

setDefaultAssetsBase(new URL('./assets/', import.meta.url).href);
if (!customElements.get('card-deck')) {
  customElements.define('card-deck', CardDeckElement);
}
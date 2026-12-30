import { CardDeckElement, setDefaultAssetsBase } from './element.ts';

const script = document.currentScript as HTMLScriptElement | null;
if (script && script.src) {
  setDefaultAssetsBase(new URL('./assets/', script.src).href);
}
if (!customElements.get('card-deck')) {
  customElements.define('card-deck', CardDeckElement);
}

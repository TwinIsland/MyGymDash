// icons.js — the single icon abstraction.
// icon(name) returns a placeholder <span>; hydrateIcons(root) inlines site/assets/icons/<name>.svg
// (Tabler Icons, stroke="currentColor") so icons inherit text color. Missing files render as an
// empty, fixed-size box, so layout never depends on an icon being present.

const ICON_DIR = 'assets/icons/';
const cache = new Map(); // name -> Promise<string|null>

const SAFE_NAME = /^[a-z0-9-]+$/;

/** HTML for an icon placeholder. `label` makes it non-decorative (role=img + aria-label). */
export function icon(name, { cls = '', label = '' } = {}) {
  const n = SAFE_NAME.test(name) ? name : '';
  const a11y = label ? `role="img" aria-label="${label.replace(/"/g, '&quot;')}"` : 'aria-hidden="true"';
  return `<span class="ico ${cls}" data-icon="${n}" ${a11y}></span>`;
}

/** Parse SVG text and return a clean <svg> string (no scripts, handlers or external refs), or null. */
export function sanitizeSvg(txt, { keepSize = false } = {}) {
  const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg || doc.querySelector('parsererror')) return null;
  svg.querySelectorAll('script, foreignObject').forEach((el) => el.remove());
  svg.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || (/href$/i.test(attr.name) && !String(attr.value).startsWith('#'))) el.removeAttribute(attr.name);
    }
  });
  if (!keepSize) { svg.removeAttribute('width'); svg.removeAttribute('height'); }
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('aria-hidden', 'true');
  return svg.outerHTML;
}

function load(name) {
  if (!cache.has(name)) {
    cache.set(name, fetch(`${ICON_DIR}${name}.svg`)
      .then((r) => (r.ok ? r.text() : null))
      .then((txt) => (txt ? sanitizeSvg(txt) : null))
      .catch(() => null));
  }
  return cache.get(name);
}

/** Replace every unhydrated icon placeholder under `root` with its inline SVG. */
export function hydrateIcons(root = document) {
  root.querySelectorAll('.ico[data-icon]:not([data-done])').forEach((el) => {
    el.dataset.done = '1';
    const name = el.dataset.icon;
    if (!name) return;
    load(name).then((svg) => { if (svg) el.innerHTML = svg; else el.classList.add('ico-missing'); });
  });
}

/** Hydrate automatically whenever new placeholders are added to the page. */
export function autoHydrateIcons() {
  hydrateIcons(document);
  new MutationObserver(() => hydrateIcons(document)).observe(document.body, { childList: true, subtree: true });
}

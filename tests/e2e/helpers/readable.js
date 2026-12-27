/**
 * Whether what is on screen can be reached and read. Both run in the page, so
 * neither may use anything from outside itself.
 */

/**
 * Text in `el` too faint to read against what is behind it, as sentences.
 * WCAG AA: 4.5:1, or 3:1 for large text and for icons that are a button's only
 * label. Disabled controls are exempt, as they are there.
 */
export function faintText(el) {
  // WebKit can go on reporting the colours of the theme before this one, though
  // it has painted the new one. A new style sheet makes it work them out again.
  const fresh = document.createElement('style');
  fresh.textContent = '* { --fresh: 1 }';
  document.head.append(fresh);
  const parse = (c) => { const [r, g, b, a = 1] = c.match(/[\d.]+/g).map(Number); return { r, g, b, a }; };
  const over = (top, under) => {
    const a = top.a + under.a * (1 - top.a);
    const mix = (k) => (a ? (top[k] * top.a + under[k] * under.a * (1 - top.a)) / a : 0);
    return { r: mix('r'), g: mix('g'), b: mix('b'), a };
  };
  const luminance = ({ r, g, b }) => [r, g, b]
    .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (one, two) => {
    const [hi, lo] = [luminance(one), luminance(two)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  // What reaches the eye: a see-through element fades its text and its
  // background together, onto whatever is behind it.
  const seen = (node, colour) => {
    let text = colour; let bare = { r: 0, g: 0, b: 0, a: 0 };
    for (let n = node; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      [text, bare] = [text, bare].map((c) => {
        const all = over(c, parse(style.backgroundColor));
        return { ...all, a: all.a * Number(style.opacity) };
      });
    }
    return [text, bare].map((c) => over(c, { r: 255, g: 255, b: 255, a: 1 }));
  };
  const faults = [];
  const check = (node, label, colour, large) => {
    if (!node.checkVisibility() || node.closest('.sr-only, :disabled, [aria-disabled="true"], [data-disabled]')) return;
    const got = ratio(...seen(node, parse(colour)));
    if (got < (large ? 3 : 4.5)) faults.push(`${got.toFixed(2)}:1 ${label.trim().slice(0, 50)}`);
  };
  for (const node of el.querySelectorAll('*')) {
    const style = getComputedStyle(node);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const words = [...node.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim();
    // An emoji is drawn in its own colours, whatever the text colour is
    if (/[\p{L}\p{N}]/u.test(words) && !node.closest('svg, option')) check(node, words, style.color, large);
    if (node.matches('input:not([type=checkbox], [type=radio], [type=file]), textarea')) {
      if (node.value) check(node, node.value, style.color, large);
      else if (node.placeholder) check(node, `placeholder ${node.placeholder}`, getComputedStyle(node, '::placeholder').color, large);
    }
    // A field is the colour of what it sits on: its outline is all there is to see
    if (node.matches('input:not([type=checkbox], [type=radio], [type=file]), textarea, select, [role="combobox"]')) {
      check(node.parentElement, `outline of ${node.getAttribute('aria-label') || node.id || node.tagName}`, style.borderTopColor, true);
    }
    if (node.matches('button') && !node.textContent.trim() && node.querySelector('svg')) {
      const icon = node.querySelector('svg');
      check(icon, `icon ${node.getAttribute('aria-label') || node.title}`, getComputedStyle(icon).color, true);
    }
  }
  return [...new Set(faults)];
}

/**
 * What is wrong with the layout of `el`, as sentences; empty when nothing is.
 * `page` is for a tab rather than a dialog: taller than the screen, and allowed
 * a table that scrolls sideways.
 */
export function layoutFaults(el, { page = false } = {}) {
  const faults = [];
  const name = (c) => (c.getAttribute('aria-label') || c.title || c.id || c.textContent || c.tagName).trim().slice(0, 50);
  const root = el.getBoundingClientRect();
  if (root.left < -1 || root.right > innerWidth + 1) faults.push(`dialog runs ${Math.round(root.left)}–${Math.round(root.right)}`);
  if (!page && (root.top < -1 || root.bottom > innerHeight + 1)) {
    if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) faults.push(`dialog is ${Math.round(root.height)}px tall and does not fit`);
  }
  const shown = [...el.querySelectorAll('button, input, select, textarea, a, [role="button"], [role="combobox"]')]
    .filter((c) => { const b = c.getBoundingClientRect(); return b.width > 1 && b.height > 1 && c.checkVisibility(); });
  for (const c of shown) {
    const box = c.getBoundingClientRect();
    for (let p = c.parentElement; p; p = p === el ? null : p.parentElement) {
      const style = getComputedStyle(p);
      if (style.overflowX === 'visible' && p !== el) continue;
      // A wide table on a page may scroll sideways; a dialog may not
      if (page && /auto|scroll/.test(style.overflowX) && p.scrollWidth > p.clientWidth) break;
      const edge = p.getBoundingClientRect();
      if (box.right > edge.right + 1 || box.left < edge.left - 1) { faults.push(`cut off: ${name(c)}`); break; }
    }
  }
  for (const b of shown) {
    if (b.matches('button') && b.scrollWidth > b.clientWidth + 1) faults.push(`text spills out of: ${name(b)}`);
  }
  for (const text of el.querySelectorAll('p, span, h1, h2, h3, h4, label')) {
    const b = text.getBoundingClientRect();
    if (b.width > 1 && text.checkVisibility() && !text.closest('svg, .sr-only') && !(page && text.closest('.overflow-x-auto, [data-radix-scroll-area-viewport]')) && b.right > root.right + 1) faults.push(`text runs out: ${name(text)}`);
    // Cut mid-word by whatever holds it. Its own ellipsis would keep its box inside.
    for (let p = text.parentElement; p && b.width > 1 && text.checkVisibility() && !text.closest('svg, .sr-only'); p = p === el ? null : p.parentElement) {
      const { overflowX } = getComputedStyle(p);
      if (overflowX === 'visible') continue;
      if (/auto|scroll/.test(overflowX) && p.scrollWidth > p.clientWidth) {
        if (p.scrollWidth > p.clientWidth + 1 && !page) faults.push(`needs scrolling sideways: ${name(text)}`);
        break;
      }
      if (b.right > p.getBoundingClientRect().right + 1) { faults.push(`text cut off: ${name(text)}`); break; }
    }
  }
  // The close button floats over the header rather than taking room in it
  const close = [...el.querySelectorAll('button')].find((b) => /^close$/i.test(name(b)))?.getBoundingClientRect();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (close && walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(walker.currentNode);
    if (!walker.currentNode.textContent.trim() || walker.currentNode.parentElement.closest('button, .sr-only, option')) continue;
    // Its icon is 16px in the middle of a 44px target; only the icon hides text
    const x = (close.left + close.right) / 2; const y = (close.top + close.bottom) / 2;
    if ([...range.getClientRects()].some((r) => r.left < x + 8 && r.right > x - 8 && r.top < y + 8 && r.bottom > y - 8)) {
      faults.push(`under the close button: ${walker.currentNode.textContent.trim()}`);
    }
  }
  shown.forEach((a, i) => shown.slice(i + 1).forEach((b) => {
    if (a.contains(b) || b.contains(a)) return;
    // Pairs in one scroll area move together; a fixed footer over it is not an overlap
    const area = (n) => n.closest('[data-radix-scroll-area-viewport]');
    if (area(a) !== area(b)) return;
    const x = a.getBoundingClientRect(); const y = b.getBoundingClientRect();
    // On a page, 44px targets on a short label row lap the select below by design.
    // What matters there is that neither is over the middle of the other.
    const over = (p, q) => Math.abs((q.left + q.right) / 2 - (p.left + p.right) / 2) < p.width / 2
      && Math.abs((q.top + q.bottom) / 2 - (p.top + p.bottom) / 2) < p.height / 2;
    if (page && !over(x, y) && !over(y, x)) return;
    if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2
      && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 2) faults.push(`overlap: ${name(a)} / ${name(b)}`);
  }));
  return [...new Set(faults)];
}

/**
 * Whatever takes the place of a loading placeholder fades in, and what sits below glides to its new place
 * instead of jumping. One observer covers every page, so no screen has to remember to animate its own content.
 */
const LOADER = '[data-loading]';
/** A larger difference is a different page layout; sliding through it would only look slow. */
const LONGEST_GLIDE_PX = 600;
const TIMING = { duration: 320, easing: 'ease-out' };

const isElement = (node) => node?.nodeType === 1;
const holdsLoader = (node) => isElement(node) && Boolean(node.matches(LOADER) || node.querySelector(LOADER));

/** For each place where placeholders left, what arrived there and what left, within one batch of DOM changes. */
export function arrivals(records) {
  const places = new Map();
  for (const record of records) {
    const loaders = [...record.removedNodes].filter(holdsLoader);
    if (!loaders.length) continue;
    const place = places.get(record.target) ?? { left: [], arrived: new Set(), next: null, target: record.target };
    place.left.push(...loaders);
    place.next = record.nextSibling ?? place.next;
    places.set(record.target, place);
  }
  for (const record of records) {
    const place = places.get(record.target);
    if (!place) continue;
    for (const node of record.addedNodes) {
      if (isElement(node) && !holdsLoader(node)) place.arrived.add(node);
    }
  }
  return [...places.values()].map(({ left, arrived, next, target }) => ({ left, arrived: [...arrived], next, target }));
}

/** How far the content below would jump, or 0 when it is too little to see or too much to slide. */
export function glideDistance(before, after) {
  const distance = Math.round(before - after);
  return Math.abs(distance) > 4 && Math.abs(distance) <= LONGEST_GLIDE_PX ? distance : 0;
}

const spanHeight = (nodes) => {
  const boxes = nodes.map((node) => node.getBoundingClientRect()).filter((box) => box.height > 0);
  return boxes.length ? Math.max(...boxes.map((box) => box.bottom)) - Math.min(...boxes.map((box) => box.top)) : 0;
};

/** What comes after a container on screen, when the container itself has nothing left after the gap. */
function following(node, root) {
  let at = node;
  while (at && at !== root && !at.nextElementSibling) at = at.parentElement;
  return at && at !== root ? at.nextElementSibling : null;
}

export function startArrivals(root) {
  const heights = new WeakMap();
  const observer = new window.MutationObserver((records) => {
    // A placeholder's height is only known while it is on screen, so note it, and its wrappers, while it is there.
    for (const loader of root.querySelectorAll(LOADER)) {
      for (let node = loader, level = 0; node && node !== root && level < 3; node = node.parentElement, level += 1) {
        heights.set(node, node.getBoundingClientRect().height);
      }
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const { left, arrived, next, target } of arrivals(records)) {
      for (const node of arrived) node.animate?.([{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], TIMING);
      const distance = glideDistance(left.reduce((sum, node) => sum + (heights.get(node) ?? 0), 0), spanHeight(arrived));
      if (!distance || !left.every((node) => heights.has(node))) continue;
      // Slide from below what arrived; when nothing did, from above whatever moved up into the gap.
      const [node, side] = arrived.length ? [arrived.at(-1), 'marginBottom'] : [next ?? following(target, root), 'marginTop'];
      if (!isElement(node) || !node.isConnected || holdsLoader(node)) continue;
      const rest = parseFloat(window.getComputedStyle(node)[side]) || 0;
      node.animate?.([{ [side]: `${rest + distance}px` }, { [side]: `${rest}px` }], TIMING);
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}

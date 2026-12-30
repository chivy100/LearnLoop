import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { screenOf } from './screen-of.js';

// Where the reader goes after each kind of move:
//   another screen            top, at once
//   browser back or forward   where they were
//   tab, filter, sort, search unmoved
//   previous or next page     start of the list

const PAGERS = '.ll-pager, .market-pagination, .community-pagination, [data-pager]';

// `instant` because the stylesheet asks for smooth scrolling, and a long glide between pages reads as a stutter.
const jump = (top) => window.scrollTo({ top, behavior: 'instant' });

/** Bottom edge of the bar that stays at the top of the window. */
function barBottom() {
  const bar = document.querySelector('.app-topbar, .public-header');
  if (!bar || !/sticky|fixed/.test(window.getComputedStyle(bar).position)) return 0;
  return Math.max(0, bar.getBoundingClientRect().bottom);
}

/** Scrolls up to an element only when its top is already hidden. */
function showTopOf(element) {
  if (!element) return;
  const gap = element.getBoundingClientRect().top - barBottom() - 12;
  if (gap < 0) jump(window.scrollY + gap);
}

/**
 * Keeps the page tall enough for a scroll position while its content is being replaced, so the scrollbar
 * does not leap. The spare height is given back as the reader scrolls up, never from under them.
 */
function createHolder() {
  let element = null;
  const release = () => {
    if (element) element.style.minHeight = '';
    element = null;
  };
  const trim = () => {
    if (!element?.isConnected) return release();
    const needed = window.scrollY + window.innerHeight - (element.getBoundingClientRect().top + window.scrollY);
    if (needed < parseFloat(element.style.minHeight)) element.style.minHeight = `${Math.max(0, needed)}px`;
  };
  return {
    release,
    trim,
    hold(top = window.scrollY) {
      const main = document.querySelector('main');
      if (!main) return;
      if (element !== main) release();
      element = main;
      main.style.minHeight = `${Math.max(0, top + window.innerHeight - (main.getBoundingClientRect().top + window.scrollY))}px`;
    },
  };
}

export default function ScrollKeeper() {
  const location = useLocation();
  const type = useNavigationType();
  const places = useRef(new Map());
  const current = useRef({ key: location.key, screen: screenOf(location.pathname), address: location.pathname + location.search });
  const holder = useRef(null);
  if (!holder.current) holder.current = createHolder();

  useEffect(() => {
    const before = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const remember = () => {
      places.current.set(current.current.key, window.scrollY);
      holder.current.trim();
    };
    // Tabs, filters and pagers replace content in place: hold the height before they do.
    const onClick = (event) => {
      const control = event.target.closest?.('[role="tab"], .ll-pill-tabs a, .ll-choices button, .ll-pager button, .market-pagination button, .community-pagination button, [data-pager] button');
      if (!control || control.disabled) return;
      const pager = control.closest(PAGERS);
      if (pager) showTopOf(pager.closest('[data-list-root], section, .content-card') ?? document.querySelector('main'));
      holder.current.hold();
    };
    window.addEventListener('scroll', remember, { passive: true });
    document.addEventListener('click', onClick, true);
    return () => {
      window.history.scrollRestoration = before;
      window.removeEventListener('scroll', remember);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  useLayoutEffect(() => {
    const previous = current.current;
    if (previous.key === location.key) return;
    const screen = screenOf(location.pathname);
    const address = location.pathname + location.search;
    current.current = { key: location.key, screen, address };
    if (type === 'POP') {
      const top = places.current.get(location.key) ?? 0;
      holder.current.hold(top);
      jump(top);
    } else if (screen !== previous.screen || address === previous.address) {
      // another screen, or the menu entry of the page already open
      holder.current.release();
      if (!location.hash) jump(0);
    } else if (type === 'PUSH') {
      showTopOf(document.querySelector('main .ll-pill-tabs'));
    }
  }, [location, type]);

  return null;
}

import { useLayoutEffect } from 'react';

const EXIT_MS = 160;

/**
 * Plays a closing animation for an overlay that React removes immediately.
 * An inert copy fades out, so component state, focus restoration and the
 * accessibility tree change at once, exactly as before.
 */
export function useExitAnimation(open, ...refs) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const nodes = refs.map((ref) => ref.current).filter(Boolean);
    return () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      queueMicrotask(() => {
        for (const node of nodes) {
          if (node.isConnected) continue;
          const ghost = node.cloneNode(true);
          ghost.classList.add('is-ghost');
          ghost.inert = true;
          ghost.setAttribute('aria-hidden', 'true');
          for (const element of [ghost, ...ghost.querySelectorAll('[id], [role]')]) {
            element.removeAttribute('id');
            element.removeAttribute('role');
          }
          document.body.append(ghost);
          setTimeout(() => ghost.remove(), EXIT_MS);
        }
      });
    };
    // The refs are stable objects; only opening and closing matter.
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

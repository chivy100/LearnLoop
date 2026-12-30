import { useLayoutEffect, useState } from 'react';

const DURATION_MS = 900;

/** Counts from zero to a whole number once. The real value is what renders first and what stays. */
export default function CountUp({ value }) {
  const [shown, setShown] = useState(value);
  // Before paint, so the final number is never seen for a moment before the count starts.
  useLayoutEffect(() => {
    setShown(value);
    if (!Number.isInteger(value) || value <= 0) return undefined;
    if (typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    setShown(0);
    let frame = 0;
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, Math.max(0, (now - start) / DURATION_MS));
      setShown(Math.round(value * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

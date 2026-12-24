import { useLayoutEffect, RefObject } from "react";

/**
 * Keeps the toolbar on one row. Pixel breakpoints cannot do this: the text zoom setting
 * scales every rem, Windows display scaling shrinks the usable width, and Windows fonts
 * run wider than macOS ones. So after every render and resize the toolbar is measured and
 * `data-density` stepped up (0 = everything, 5 = icons only) until nothing overflows.
 * The CSS for each step lives next to `.toolbar` in styles.css.
 */
export const MAX_DENSITY = 5;

export function useToolbarFit(ref: RefObject<HTMLElement | null>, deps: unknown[]) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      for (let level = 0; level <= MAX_DENSITY; level++) {
        el.dataset.density = String(level);
        if (el.scrollWidth <= el.clientWidth + 1) return;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

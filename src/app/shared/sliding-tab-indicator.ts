import { QueryList, ElementRef } from '@angular/core';

export interface TabSlot { left: number; width: number; }

/**
 * Measures the active tab's position relative to the switcher's padding edge.
 * Returns { left, width } suitable for positioning a sliding indicator absolutely
 * inside the switcher: `left` is from the padding edge (what CSS `left` uses),
 * `width` is the tab's border-box width.
 *
 * Replaces the previous approach of guessing tab widths in hardcoded pixels,
 * which mis-sized and mis-placed the active pill whenever fonts, icons,
 * padding, or responsive values changed.
 */
export function measureActiveTabSlot(
  tabs: QueryList<ElementRef<HTMLElement>>,
  container: ElementRef<HTMLElement>,
  activeIndex: number,
): TabSlot | null {
  const tab = tabs.toArray()[activeIndex]?.nativeElement;
  const cont = container.nativeElement;
  if (!tab) return null;
  const tr = tab.getBoundingClientRect();
  const cr = cont.getBoundingClientRect();
  const paddingLeft = parseFloat(getComputedStyle(cont).paddingLeft || '0') || 0;
  return {
    left: tr.left - cr.left - paddingLeft,
    width: tr.width,
  };
}

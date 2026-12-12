/** Hysteresis prevents the compact header changing state around one threshold. */
export function shouldCollapseHeader(scrollTop: number, wasCollapsed: boolean): boolean {
  return wasCollapsed ? scrollTop >= 8 : scrollTop > 24;
}

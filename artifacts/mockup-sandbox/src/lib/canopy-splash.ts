export const CANOPY_SPLASH_KEY = "canopy-splash-seen-v1";

export function claimCanopySplash(
  getStorage: () => Pick<Storage, "getItem" | "setItem">,
): boolean {
  try {
    const storage = getStorage();
    if (storage.getItem(CANOPY_SPLASH_KEY) !== null) return false;
    storage.setItem(CANOPY_SPLASH_KEY, "true");
    return true;
  } catch {
    return false;
  }
}

export function canopySplashPlan(reducedMotion: boolean): {
  variant: "full" | "fade";
  durationMs: number;
} {
  return reducedMotion
    ? { variant: "fade", durationMs: 600 }
    : { variant: "full", durationMs: 2200 };
}

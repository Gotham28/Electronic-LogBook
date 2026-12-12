export type MochiIdleAction = "blink" | "yawn";

export function nextIdleDelayMs(random: () => number): number {
  return 6000 + Math.floor(Math.min(0.999999999, Math.max(0, random())) * 8001);
}

export function pickIdleAction(random: () => number): MochiIdleAction {
  return random() < 0.5 ? "blink" : "yawn";
}

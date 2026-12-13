import { pickNextStep } from "./next-step.ts";
import type { ProgressGap } from "./logbook-minimums.ts";

export type MochiAnimationPhase = "still" | "loading" | "playing";

export type MochiAnimationState = {
  phase: MochiAnimationPhase;
  playKey: boolean | string | number | null;
};

export type MochiAnimationEvent =
  | { type: "play"; playKey: boolean | string | number; enabled: boolean }
  | { type: "loaded" }
  | { type: "ended" }
  | { type: "disabled" };

export const initialMochiAnimationState: MochiAnimationState = { phase: "still", playKey: null };

export type MochiCelebrateDecision = {
  celebrate: boolean;
  celebrateLabel?: string;
  nextPointed: string | null;
};

export function decideMochiCelebrate(
  gaps: ProgressGap[] | null,
  pointedLabel: string | null,
  celebratedSet: ReadonlySet<string>,
): MochiCelebrateDecision {
  if (gaps === null) return { celebrate: false, nextPointed: pointedLabel };
  const labels = new Set(gaps.map((gap) => gap.label));
  const celebrate = pointedLabel !== null && !labels.has(pointedLabel) && !celebratedSet.has(pointedLabel);
  return {
    celebrate,
    ...(celebrate ? { celebrateLabel: pointedLabel } : {}),
    nextPointed: pickNextStep(gaps)?.label ?? null,
  };
}

export function transitionMochiAnimation(
  state: MochiAnimationState,
  event: MochiAnimationEvent,
  loop = false,
): MochiAnimationState {
  switch (event.type) {
    case "play":
      if (event.playKey === false) return { phase: "still", playKey: null };
      if (!event.enabled || event.playKey === state.playKey) return state;
      return { phase: "loading", playKey: event.playKey };
    case "loaded":
      return state.phase === "loading" ? { ...state, phase: "playing" } : state;
    case "ended":
      return loop || state.phase !== "playing" ? state : { ...state, phase: "still" };
    case "disabled":
      return { phase: "still", playKey: state.playKey };
  }
}


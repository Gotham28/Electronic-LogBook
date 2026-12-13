import { pickNextStep } from "./next-step.ts";
import type { ProgressGap } from "./logbook-minimums.ts";

export type MochiAnimationPhase = "still" | "loading" | "playing";

export type MochiPlaybackAttempt = {
  clip: string;
  requestId: string;
  phase: MochiAnimationPhase;
  loop: boolean;
};

export type MochiAnimationState = { attempt: MochiPlaybackAttempt | null };

export type MochiPlaybackInputs = { clip: string; play: boolean | string | number; loop: boolean; eligible: boolean };

export function sameMochiPlaybackInputs(left: MochiPlaybackInputs | null, right: MochiPlaybackInputs): boolean {
  return left !== null && left.clip === right.clip && Object.is(left.play, right.play) && left.loop === right.loop && left.eligible === right.eligible;
}

export type MochiAnimationEvent =
  | { type: "play"; attempt: MochiPlaybackAttempt }
  | { type: "loaded"; requestId: string }
  | { type: "failed"; requestId: string }
  | { type: "reset" };

export const initialMochiAnimationState: MochiAnimationState = { attempt: null };

export function transitionMochiAnimation(
  state: MochiAnimationState,
  event: MochiAnimationEvent,
): MochiAnimationState {
  switch (event.type) {
    case "play":
      if (state.attempt?.requestId === event.attempt.requestId) return state;
      return { attempt: { ...event.attempt, phase: "loading" } };
    case "loaded":
      if (state.attempt?.requestId !== event.requestId || state.attempt.phase !== "loading") return state;
      return { attempt: { ...state.attempt, phase: "playing" } };
    case "failed":
      if (state.attempt?.requestId !== event.requestId) return state;
      return { attempt: { ...state.attempt, phase: "still" } };
    case "reset":
      return initialMochiAnimationState;
  }
}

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

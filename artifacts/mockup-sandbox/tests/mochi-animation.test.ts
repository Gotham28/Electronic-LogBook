import assert from "node:assert/strict";
import test from "node:test";
import {
  decideMochiCelebrate,
  initialMochiAnimationState,
  sameMochiPlaybackInputs,
  transitionMochiAnimation,
} from "../src/lib/mochi-animation.ts";

const attempt = (requestId: string, clip = "wave") => ({ clip, requestId, phase: "loading" as const, loop: false });

test("compares playback keys with Object.is semantics", () => {
  const base = { clip: "wave", play: Number.NaN, loop: false, eligible: true };
  assert.equal(sameMochiPlaybackInputs(base, { ...base }), true);
  assert.equal(sameMochiPlaybackInputs(base, { ...base, play: 0 }), false);
  assert.equal(sameMochiPlaybackInputs(base, { ...base, clip: "thinking" }), false);
  assert.equal(sameMochiPlaybackInputs(null, base), false);
});

test("starts a playback attempt in loading and advances only that attempt when loaded", () => {
  const loading = transitionMochiAnimation(initialMochiAnimationState, { type: "play", attempt: attempt("req-1") });
  assert.equal(loading.attempt?.phase, "loading");
  const playing = transitionMochiAnimation(loading, { type: "loaded", requestId: "req-1" });
  assert.equal(playing.attempt?.phase, "playing");
  assert.equal(transitionMochiAnimation(playing, { type: "loaded", requestId: "req-1" }), playing);
});

test("ignores duplicate play requests and stale load or failure callbacks", () => {
  const first = transitionMochiAnimation(initialMochiAnimationState, { type: "play", attempt: attempt("req-1") });
  assert.equal(transitionMochiAnimation(first, { type: "play", attempt: attempt("req-1") }), first);
  const second = transitionMochiAnimation(first, { type: "play", attempt: attempt("req-2", "thinking") });
  assert.equal(transitionMochiAnimation(second, { type: "loaded", requestId: "req-1" }), second);
  assert.equal(transitionMochiAnimation(second, { type: "failed", requestId: "req-1" }), second);
});

test("reset and a new request ID replay, while a failed request returns to the still", () => {
  const first = transitionMochiAnimation(initialMochiAnimationState, { type: "play", attempt: attempt("req-1") });
  const reset = transitionMochiAnimation(first, { type: "reset" });
  assert.equal(reset.attempt, null);
  const replay = transitionMochiAnimation(reset, { type: "play", attempt: attempt("req-2") });
  assert.notEqual(replay.attempt?.requestId, first.attempt?.requestId);
  const failed = transitionMochiAnimation(replay, { type: "failed", requestId: "req-2" });
  assert.equal(failed.attempt?.phase, "still");
});

test("celebrates a pointed target once after it disappears", () => {
  assert.deepEqual(decideMochiCelebrate([], "Cases", new Set()), { celebrate: true, celebrateLabel: "Cases", nextPointed: null });
  assert.deepEqual(decideMochiCelebrate([], "Cases", new Set(["Cases"])), { celebrate: false, nextPointed: null });
  assert.deepEqual(decideMochiCelebrate([{ label: "Cases", verified: 2, target: 5 }], "Cases", new Set()), { celebrate: false, nextPointed: "Cases" });
  assert.deepEqual(decideMochiCelebrate(null, "Cases", new Set()), { celebrate: false, nextPointed: "Cases" });
  assert.deepEqual(decideMochiCelebrate([{ label: "Procedures", verified: 2, target: 5 }], "Cases", new Set()), { celebrate: true, celebrateLabel: "Cases", nextPointed: "Procedures" });
  assert.deepEqual(decideMochiCelebrate([{ label: "Cases", verified: 2, target: 5 }], null, new Set()), { celebrate: false, nextPointed: "Cases" });
});

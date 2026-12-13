import assert from "node:assert/strict";
import test from "node:test";
import { decideMochiCelebrate, initialMochiAnimationState, transitionMochiAnimation } from "../src/lib/mochi-animation.ts";

test("one-shot playback moves from still through loading and playing back to still", () => {
  const loading = transitionMochiAnimation(initialMochiAnimationState, { type: "play", playKey: 1, enabled: true });
  assert.equal(loading.phase, "loading");
  const playing = transitionMochiAnimation(loading, { type: "loaded" });
  assert.equal(playing.phase, "playing");
  assert.equal(transitionMochiAnimation(playing, { type: "ended" }).phase, "still");
});

test("reduced motion and desktop eligibility keep playback still", () => {
  assert.equal(transitionMochiAnimation(initialMochiAnimationState, { type: "play", playKey: 1, enabled: false }), initialMochiAnimationState);
});

test("a changed play key replays and loop playback does not end", () => {
  const first = transitionMochiAnimation(initialMochiAnimationState, { type: "play", playKey: 1, enabled: true });
  const replay = transitionMochiAnimation(first, { type: "play", playKey: 2, enabled: true });
  assert.equal(replay.phase, "loading");
  assert.equal(replay.playKey, 2);
  const playing = transitionMochiAnimation(replay, { type: "loaded" }, true);
  assert.equal(transitionMochiAnimation(playing, { type: "ended" }, true), playing);
});

test("celebrates a pointed target once after it disappears", () => {
  assert.deepEqual(decideMochiCelebrate([], "Cases", new Set()), { celebrate: true, celebrateLabel: "Cases", nextPointed: null });
  assert.deepEqual(decideMochiCelebrate([], "Cases", new Set(["Cases"])), { celebrate: false, nextPointed: null });
  assert.deepEqual(decideMochiCelebrate([{ label: "Cases", verified: 2, target: 5 }], "Cases", new Set()), { celebrate: false, nextPointed: "Cases" });
  assert.deepEqual(decideMochiCelebrate(null, "Cases", new Set()), { celebrate: false, nextPointed: "Cases" });
  assert.deepEqual(decideMochiCelebrate([{ label: "Procedures", verified: 2, target: 5 }], "Cases", new Set()), { celebrate: true, celebrateLabel: "Cases", nextPointed: "Procedures" });
  assert.deepEqual(decideMochiCelebrate([{ label: "Cases", verified: 2, target: 5 }], null, new Set()), { celebrate: false, nextPointed: "Cases" });
});

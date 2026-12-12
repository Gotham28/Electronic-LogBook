import assert from "node:assert/strict";
import test from "node:test";
import { shouldShowDeclaration, startDeclarationCheck } from "../src/lib/declarationGate.ts";

const userId = 42;
const key = `disclaimer_accepted_${userId}`;

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
  };
}

async function rejectProfile() {
  throw new Error("Profile unavailable");
}

test("server acceptance hides the declaration and caches the flag", async () => {
  const storage = createStorage();
  const getProfile = async () => ({ student: { declarationAcceptedAt: "2026-12-12T00:00:00Z" } });

  assert.equal(await shouldShowDeclaration({ userId, isDemo: false, storage, getProfile }), false);
  assert.equal(storage.getItem(key), "true");
});

test("a null acceptance timestamp shows the declaration without caching", async () => {
  const storage = createStorage();
  const getProfile = async () => ({ student: { declarationAcceptedAt: null } });

  assert.equal(await shouldShowDeclaration({ userId, isDemo: false, storage, getProfile }), true);
  assert.equal(storage.getItem(key), null);
});

test("a rejected profile check shows the declaration without caching", async () => {
  const storage = createStorage();

  assert.equal(await shouldShowDeclaration({ userId, isDemo: false, storage, getProfile: rejectProfile }), true);
  assert.equal(storage.getItem(key), null);
});

test("a local flag hides the declaration without checking the profile", async (t) => {
  const storage = createStorage();
  storage.setItem(key, "true");
  const getProfile = t.mock.fn(rejectProfile);

  assert.equal(await shouldShowDeclaration({ userId, isDemo: false, storage, getProfile }), false);
  assert.equal(getProfile.mock.callCount(), 0);
});

test("demo mode without a flag shows the declaration without checking the profile", async (t) => {
  const storage = createStorage();
  const getProfile = t.mock.fn(rejectProfile);

  assert.equal(await shouldShowDeclaration({ userId, isDemo: true, storage, getProfile }), true);
  assert.equal(getProfile.mock.callCount(), 0);
  assert.equal(storage.getItem(key), null);
});

function fakeTimer() {
  let callback: (() => void) | undefined;
  let cleared = false;
  return {
    setTimer: (fn: () => void, _ms: number) => { callback = fn; return 1; },
    clearTimer: (_handle: unknown) => { cleared = true; },
    fire: () => callback?.(),
    wasCleared: () => cleared,
  };
}

function events() {
  const calls: string[] = [];
  return { calls, onChecking: () => calls.push("checking"), onShow: () => calls.push("show"), onClear: () => calls.push("clear") };
}

test("pending profile accepted answer clears after checking", async () => {
  const timer = fakeTimer();
  const calls = events();
  startDeclarationCheck({ userId, isDemo: false, storage: createStorage(), getProfile: async () => ({ student: { declarationAcceptedAt: "now" } }), ...timer, ...calls });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls.calls, ["checking", "clear"]);
});

test("timeout shows declaration when profile remains pending", () => {
  const timer = fakeTimer();
  const calls = events();
  startDeclarationCheck({ userId, isDemo: false, storage: createStorage(), getProfile: () => new Promise(() => {}), ...timer, ...calls });
  timer.fire();
  assert.deepEqual(calls.calls, ["checking", "show"]);
});

test("late accepted profile does not clear after timeout", async () => {
  const timer = fakeTimer();
  const calls = events();
  let resolve!: (value: { student: { declarationAcceptedAt: string } }) => void;
  startDeclarationCheck({ userId, isDemo: false, storage: createStorage(), getProfile: () => new Promise((r) => { resolve = r; }), ...timer, ...calls });
  timer.fire();
  resolve({ student: { declarationAcceptedAt: "now" } });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls.calls, ["checking", "show"]);
});

test("cancel while pending clears timer and suppresses callbacks", async () => {
  const timer = fakeTimer();
  const calls = events();
  const cancel = startDeclarationCheck({ userId, isDemo: false, storage: createStorage(), getProfile: async () => ({ student: null }), ...timer, ...calls });
  cancel();
  timer.fire();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(timer.wasCleared(), true);
  assert.deepEqual(calls.calls, ["checking"]);
});

test("local flag clears synchronously without checking", () => {
  const storage = createStorage();
  storage.setItem(key, "true");
  const calls = events();
  startDeclarationCheck({ userId, isDemo: false, storage, getProfile: async () => ({ student: null }), ...calls });
  assert.deepEqual(calls.calls, ["clear"]);
});

test("demo without flag shows synchronously without checking", () => {
  const calls = events();
  startDeclarationCheck({ userId, isDemo: true, storage: createStorage(), getProfile: async () => ({ student: null }), ...calls });
  assert.deepEqual(calls.calls, ["show"]);
});

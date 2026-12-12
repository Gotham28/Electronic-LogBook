import assert from "node:assert/strict";
import test from "node:test";
import { shouldShowDeclaration } from "../src/lib/declarationGate.ts";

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

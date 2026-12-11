import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  decryptDraft,
  encryptDraft,
  importDraftKey,
} from "../../mockup-sandbox/src/lib/offline/draft-crypto.js";
import {
  CLIENT_REJECTED_MESSAGE,
  DRAFT_TTL_MS,
  SEND_FAILED_MESSAGE,
  classifySendResult,
  computeExpiresAt,
  failureMessageForStatus,
  isExpired,
  isQueueableFailure,
  recordsToWipeOnUser,
} from "../../mockup-sandbox/src/lib/offline/outbox-policy.js";

function makeBase64UrlKey(byteLength = 32): string {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(byteLength));
  return Buffer.from(raw).toString("base64url");
}

test("draft-crypto round-trips payloads including non-ASCII text and keeps keys non-extractable", async () => {
  const key = await importDraftKey(makeBase64UrlKey(32));
  assert.equal(key.extractable, false);

  const meta = { id: randomUUID(), ownerUserId: 42 };
  const payload = {
    date: "2026-12-09",
    patientUhid: "TEST-UHID-0001",
    diagnosisFinal: "Test diagnosis — ശ്വാസതടസ്സം / café naïve",
    patientAge: "6 years",
    customFields: { ward: "NICU-II" },
  };

  const encrypted = await encryptDraft(key, payload, meta);
  assert.equal(Buffer.from(encrypted.iv, "base64").length, 12);

  const decrypted = await decryptDraft<typeof payload>(key, encrypted, meta);
  assert.deepEqual(decrypted, payload);
});

test("draft-crypto rejects wrong key, wrong record id, wrong ownerUserId, and tampered ciphertext", async () => {
  const key1 = await importDraftKey(makeBase64UrlKey(32));
  const key2 = await importDraftKey(makeBase64UrlKey(32));
  const id = randomUUID();
  const meta = { id, ownerUserId: 101 };
  const payload = { patientUhid: "TEST-UHID-0001", diagnosisFinal: "Test diagnosis" };

  const encrypted = await encryptDraft(key1, payload, meta);

  await assert.rejects(() => decryptDraft(key2, encrypted, meta));
  await assert.rejects(() => decryptDraft(key1, encrypted, { id: randomUUID(), ownerUserId: 101 }));
  await assert.rejects(() => decryptDraft(key1, encrypted, { id, ownerUserId: 102 }));

  const tamperedBytes = Buffer.from(encrypted.ciphertext, "base64");
  tamperedBytes[0] ^= 0xff;
  await assert.rejects(() =>
    decryptDraft(key1, { iv: encrypted.iv, ciphertext: tamperedBytes.toString("base64") }, meta),
  );
});

test("draft-crypto ciphertext bytes and base64 string never expose plaintext UHID or diagnosis, and IVs are unique", async () => {
  const key = await importDraftKey(makeBase64UrlKey(32));
  const meta = { id: randomUUID(), ownerUserId: 7 };
  const payload = {
    patientUhid: "TEST-UHID-0001",
    diagnosisFinal: "Test diagnosis",
  };

  const first = await encryptDraft(key, payload, meta);
  const second = await encryptDraft(key, payload, meta);

  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);

  for (const encrypted of [first, second]) {
    const rawCiphertext = Buffer.from(encrypted.ciphertext, "base64");
    assert.equal(encrypted.ciphertext.includes("TEST-UHID-0001"), false);
    assert.equal(encrypted.ciphertext.includes("Test diagnosis"), false);
    assert.equal(rawCiphertext.includes(Buffer.from("TEST-UHID-0001", "utf8")), false);
    assert.equal(rawCiphertext.includes(Buffer.from("Test diagnosis", "utf8")), false);
  }
});

test("importDraftKey rejects wrong-length or malformed keys", async () => {
  await assert.rejects(() => importDraftKey(""));
  await assert.rejects(() => importDraftKey(makeBase64UrlKey(16)));
  await assert.rejects(() => importDraftKey(makeBase64UrlKey(31)));
  await assert.rejects(() => importDraftKey(makeBase64UrlKey(33)));
  await assert.rejects(() => importDraftKey("not!valid!base64url!"));
});

test("classifySendResult maps HTTP and network status codes", () => {
  const expected: Array<[number, ReturnType<typeof classifySendResult>]> = [
    [200, "sent"],
    [201, "sent"],
    [0, "retry"],
    [408, "retry"],
    [429, "retry"],
    [500, "retry"],
    [502, "retry"],
    [503, "retry"],
    [504, "retry"],
    [401, "pause"],
    [402, "failed"],
    [400, "failed"],
    [403, "failed"],
    [404, "failed"],
    [409, "failed"],
    [422, "failed"],
    [418, "failed"],
    [302, "failed"],
  ];

  for (const [status, outcome] of expected) {
    assert.equal(classifySendResult(status), outcome, `status ${status}`);
  }
});

test("isExpired enforces the 7-day TTL boundary", () => {
  const createdAt = 1_700_000_000_000;
  const expiresAt = computeExpiresAt(createdAt);
  assert.equal(expiresAt, createdAt + DRAFT_TTL_MS);
  assert.equal(isExpired({ expiresAt }, expiresAt - 1), false);
  assert.equal(isExpired({ expiresAt }, expiresAt), true);
  assert.equal(isExpired({ expiresAt }, expiresAt + 1), true);
});

test("recordsToWipeOnUser wipes only other users' drafts for real accounts", () => {
  const records = [
    { id: "a", ownerUserId: 10 },
    { id: "b", ownerUserId: 10 },
    { id: "c", ownerUserId: 20 },
  ];

  assert.deepEqual(recordsToWipeOnUser(records, { id: 10 }), [{ id: "c", ownerUserId: 20 }]);
  assert.deepEqual(
    recordsToWipeOnUser(records, { id: 20 }).map((r) => r.id),
    ["a", "b"],
  );
  assert.deepEqual(
    recordsToWipeOnUser(records, { id: 99 }).map((r) => r.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(recordsToWipeOnUser(records, { id: 20, isDemoMode: true }), []);
  assert.deepEqual(recordsToWipeOnUser(records, { id: 20, impersonated: true }), []);
  assert.deepEqual(recordsToWipeOnUser(records, null), []);
});

test("isQueueableFailure queues network/gateway failures and offline submits", () => {
  assert.equal(isQueueableFailure({ status: 0 }, true), true);
  assert.equal(isQueueableFailure({ status: 502 }, true), true);
  assert.equal(isQueueableFailure({ status: 503 }, true), true);
  assert.equal(isQueueableFailure({ status: 504 }, true), true);

  assert.equal(isQueueableFailure({ status: 400 }, true), false);
  assert.equal(isQueueableFailure({ status: 401 }, true), false);
  assert.equal(isQueueableFailure({ status: 402 }, true), false);
  assert.equal(isQueueableFailure({ status: 500 }, true), false);
  assert.equal(isQueueableFailure(new Error("boom"), true), false);
  assert.equal(isQueueableFailure(null, true), false);

  assert.equal(isQueueableFailure({ status: 400 }, false), true);
  assert.equal(isQueueableFailure({ status: 0 }, false), true);
  assert.equal(isQueueableFailure(new Error("offline"), false), true);
});

test("failureMessageForStatus returns generic messages without server text", () => {
  const allowedMessages = new Set([CLIENT_REJECTED_MESSAGE, SEND_FAILED_MESSAGE]);
  assert.equal(CLIENT_REJECTED_MESSAGE, "The server didn't accept this entry. Open it to fix and resend.");
  assert.equal(SEND_FAILED_MESSAGE, "This entry could not be sent. Open it to review.");

  for (const status of [400, 403, 422, 499]) {
    const msg = failureMessageForStatus(status);
    assert.equal(msg, CLIENT_REJECTED_MESSAGE, `status ${status}`);
    assert.ok(allowedMessages.has(msg));
  }

  for (const status of [500, 0]) {
    const msg = failureMessageForStatus(status);
    assert.equal(msg, SEND_FAILED_MESSAGE, `status ${status}`);
    assert.ok(allowedMessages.has(msg));
  }
});

test("recordsToWipeOnUser wipes other users' drafts for non-student real accounts and skips demo/impersonated/null", () => {
  const records = [
    { id: "draft-3", ownerUserId: 3 },
    { id: "draft-7", ownerUserId: 7 },
  ];

  assert.deepEqual(recordsToWipeOnUser(records, { id: 7 }), [{ id: "draft-3", ownerUserId: 3 }]);
  assert.deepEqual(recordsToWipeOnUser(records, { id: 7, isDemoMode: true }), []);
  assert.deepEqual(recordsToWipeOnUser(records, { id: 7, impersonated: true }), []);
  assert.deepEqual(recordsToWipeOnUser(records, null), []);
});

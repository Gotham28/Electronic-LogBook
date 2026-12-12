import * as React from "react";
import { toast } from "sonner";
import { ApiError, apiGet, apiPost } from "@/lib/apiClient";
import { DEMO_SESSION_CHANGED_EVENT } from "@/lib/demoSession";
import {
  getCurrentUser,
  getDraftKey,
  SESSION_CLEARED_EVENT,
  SESSION_EXPIRED_EVENT,
  SESSION_USER_CHANGED_EVENT,
  saveDraftKey,
  type UserSession,
} from "@/lib/session";
import { decryptDraft, encryptDraft, importDraftKey, type DraftCryptoKey } from "./draft-crypto";
import {
  classifySendResult,
  computeExpiresAt,
  failureMessageForStatus,
  isExpired,
  isQueueableFailure,
  recordsToWipeOnUser,
  type OutboxKind,
  type OutboxStatus,
} from "./outbox-policy";
import {
  OutboxUnavailableError,
  clearAllRecords,
  deleteRecord,
  getAllRecords,
  getRecord,
  putRecord,
  type OutboxRecord,
} from "./outbox-store";

export interface OutboxSummary {
  kind: OutboxKind;
  date: string;
  label: string;
}

export interface OutboxEntryView {
  id: string;
  kind: OutboxKind;
  createdAt: number;
  expiresAt: number;
  status: OutboxStatus;
  lastStatus?: number;
  lastMessage?: string;
  summary: OutboxSummary | null;
}

export interface OutboxSnapshot {
  enabled: boolean;
  count: number;
  online: boolean;
  hasKey: boolean;
  error: string | null;
  records: OutboxEntryView[];
}

export type CreateOrQueueResult<T = any> =
  | { outcome: "sent"; data: T }
  | { outcome: "queued" };

const OFFLINE_UNAVAILABLE_ERROR =
  "You are offline and this device cannot save drafts. Try again when you have signal.";
const OUTBOX_SENT_EVENT = "elogbook:outbox-sent";
const FLUSH_LOCK_NAME = "elogbook-outbox-flush";
const FLUSH_INTERVAL_MS = 60_000;

function getEnabledStudentUser(): UserSession | null {
  if (typeof window === "undefined") return null;
  const user = getCurrentUser();
  if (!user || user.role !== "student" || user.isDemoMode || user.impersonated || user.testRoles) {
    return null;
  }
  return user;
}

function isOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

function getSessionScopeKey(user: UserSession | null): string | null {
  if (!user) return null;
  return `${user.id}:${user.role}:${Boolean(user.isDemoMode)}:${Boolean(user.impersonated)}`;
}

let snapshot: OutboxSnapshot = {
  enabled: false,
  count: 0,
  online: isOnline(),
  hasKey: false,
  error: null,
  records: [],
};

const listeners = new Set<() => void>();
let started = false;
let lastStartedUserKey: string | null | undefined = undefined;
let persistRequested = false;
let activeFlush: Promise<void> | null = null;
let inFlushPass = false;
let cachedKeyInfo: { userId: number; rawKey: string; cryptoKey: DraftCryptoKey } | null = null;

function emitSnapshot(next: OutboxSnapshot): void {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): OutboxSnapshot {
  return snapshot;
}

function resetDisabledSnapshot(): void {
  cachedKeyInfo = null;
  emitSnapshot({
    enabled: false,
    count: 0,
    online: isOnline(),
    hasKey: false,
    error: null,
    records: [],
  });
}

async function resolveCryptoKey(userId: number): Promise<DraftCryptoKey | null> {
  const rawKey = getDraftKey();
  if (!rawKey) {
    cachedKeyInfo = null;
    return null;
  }
  if (cachedKeyInfo && cachedKeyInfo.userId === userId && cachedKeyInfo.rawKey === rawKey) {
    return cachedKeyInfo.cryptoKey;
  }
  const cryptoKey = await importDraftKey(rawKey);
  cachedKeyInfo = { userId, rawKey, cryptoKey };
  return cryptoKey;
}

function buildSummary(kind: OutboxKind, payload: unknown): OutboxSummary {
  const data = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const date = typeof data.date === "string" ? data.date : "";
  if (kind === "case") {
    const category = typeof data.category === "string" ? data.category.trim() : "";
    const diagnosis =
      typeof data.diagnosisFinal === "string" && data.diagnosisFinal.trim()
        ? data.diagnosisFinal.trim()
        : typeof data.diagnosisProvisional === "string"
          ? data.diagnosisProvisional.trim()
          : "";
    const label = [category, diagnosis].filter(Boolean).join(" · ") || "Clinical case";
    return { kind, date, label };
  }
  const procedureName = typeof data.procedureName === "string" ? data.procedureName.trim() : "";
  return { kind, date, label: procedureName || "Procedure" };
}

function notifyExpiredCount(count: number): void {
  if (count <= 0) return;
  toast.info(
    count === 1
      ? "1 unsent entry expired and was deleted"
      : `${count} unsent entries expired and were deleted`,
  );
}

async function purgeExpiredRecords(allRecords: OutboxRecord[], currentUserId?: number): Promise<OutboxRecord[]> {
  const now = Date.now();
  const kept: OutboxRecord[] = [];
  let expiredForCurrentUser = 0;

  for (const record of allRecords) {
    if (isExpired(record, now)) {
      await deleteRecord(record.id);
      if (currentUserId !== undefined && record.ownerUserId === currentUserId) {
        expiredForCurrentUser += 1;
      }
    } else {
      kept.push(record);
    }
  }

  notifyExpiredCount(expiredForCurrentUser);
  return kept;
}

function toUnavailableMessage(err: unknown): string {
  if (err instanceof OutboxUnavailableError || (err instanceof Error && err.name === "OutboxUnavailableError")) {
    return err.message;
  }
  return "Offline draft storage is unavailable on this device.";
}

async function refreshInternal(user: UserSession): Promise<void> {
  let allRecords: OutboxRecord[];
  try {
    allRecords = await getAllRecords();
    allRecords = await purgeExpiredRecords(allRecords, user.id);
  } catch (err) {
    emitSnapshot({
      enabled: true,
      count: snapshot.count,
      online: isOnline(),
      hasKey: Boolean(getDraftKey()),
      error: toUnavailableMessage(err),
      records: snapshot.records,
    });
    return;
  }

  const ownRecords = allRecords
    .filter((record) => record.ownerUserId === user.id)
    .sort((a, b) => a.createdAt - b.createdAt);

  let cryptoKey: DraftCryptoKey | null = null;
  try {
    cryptoKey = await resolveCryptoKey(user.id);
  } catch {
    cryptoKey = null;
  }

  const views: OutboxEntryView[] = [];
  for (const record of ownRecords) {
    let status = record.status;
    let summary: OutboxSummary | null = null;

    if (cryptoKey && status !== "unreadable") {
      try {
        const decrypted = await decryptDraft(cryptoKey, record, {
          id: record.id,
          ownerUserId: user.id,
        });
        summary = buildSummary(record.kind, decrypted);
      } catch {
        status = "unreadable";
        try {
          await putRecord({ ...record, status: "unreadable" });
        } catch {
          // Ignore write errors while computing views; record remains unreadable in UI.
        }
      }
    }

    views.push({
      id: record.id,
      kind: record.kind,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      status,
      lastStatus: record.lastStatus,
      lastMessage: record.lastMessage,
      summary,
    });
  }

  emitSnapshot({
    enabled: true,
    count: views.length,
    online: isOnline(),
    hasKey: Boolean(cryptoKey),
    error: null,
    records: views,
  });
}

/** Refreshes the in-memory outbox state for the active student session. */
export async function refreshOutbox(): Promise<void> {
  const user = getEnabledStudentUser();
  if (!user) {
    resetDisabledSnapshot();
    return;
  }
  await refreshInternal(user);
}

/** Fetches and stores the per-user AES-GCM draft key for the signed-in student. */
export async function fetchDraftKey(): Promise<string | null> {
  const user = getEnabledStudentUser();
  if (!user) return null;

  const response = await apiGet<{ version: number; key: string }>("/api/auth/draft-key");
  if (!response || typeof response.key !== "string" || !response.key) {
    throw new OutboxUnavailableError("Draft encryption key could not be loaded.");
  }

  const cryptoKey = await importDraftKey(response.key);
  saveDraftKey(response.key);
  cachedKeyInfo = { userId: user.id, rawKey: response.key, cryptoKey };
  await refreshInternal(user);

  if (!inFlushPass && isOnline()) {
    void flushOutbox();
  }
  return response.key;
}

/** Encrypts and persists a new or updated draft record in IndexedDB. */
export async function queueDraft(
  kind: OutboxKind,
  payload: unknown,
  id: string,
): Promise<void> {
  const user = getEnabledStudentUser();
  if (!user) return;
  ensureOutboxStarted();

  let cryptoKey: DraftCryptoKey | null = null;
  try {
    cryptoKey = await resolveCryptoKey(user.id);
  } catch {
    cryptoKey = null;
  }
  if (!cryptoKey) {
    throw new OutboxUnavailableError("Draft encryption key is not available on this device.");
  }

  const createdAt = Date.now();
  const expiresAt = computeExpiresAt(createdAt);
  const { iv, ciphertext } = await encryptDraft(cryptoKey, payload, {
    id,
    ownerUserId: user.id,
  });

  const record: OutboxRecord = {
    id,
    ownerUserId: user.id,
    kind,
    createdAt,
    expiresAt,
    status: "queued",
    keyVersion: 1,
    iv,
    ciphertext,
  };

  await putRecord(record);

  if (!persistRequested && typeof navigator !== "undefined" && navigator.storage?.persist) {
    persistRequested = true;
    void navigator.storage.persist().catch(() => {});
  }

  await refreshInternal(user);
  if (isOnline()) {
    void flushOutbox();
  }
}

/** Sends a create request online or queues it encrypted locally when offline/gateway-unavailable. */
export async function createOrQueue<T = any>({
  kind,
  url,
  payload,
  id,
}: {
  kind: OutboxKind;
  url: string;
  payload: unknown;
  id: string;
}): Promise<CreateOrQueueResult<T>> {
  const user = getEnabledStudentUser();
  const headers = { "Idempotency-Key": id };

  if (!user) {
    const data = await apiPost<T>(url, payload, { headers });
    return { outcome: "sent", data };
  }

  ensureOutboxStarted();

  if (!isOnline()) {
    try {
      await queueDraft(kind, payload, id);
      return { outcome: "queued" };
    } catch (queueErr) {
      if (
        queueErr instanceof OutboxUnavailableError ||
        (queueErr instanceof Error && queueErr.name === "OutboxUnavailableError")
      ) {
        throw new Error(OFFLINE_UNAVAILABLE_ERROR);
      }
      throw queueErr;
    }
  }

  try {
    const data = await apiPost<T>(url, payload, { headers });
    return { outcome: "sent", data };
  } catch (err) {
    if (!isQueueableFailure(err, isOnline())) {
      throw err;
    }
    try {
      await queueDraft(kind, payload, id);
      return { outcome: "queued" };
    } catch {
      throw err;
    }
  }
}

async function runFlushPass(targetId?: string): Promise<void> {
  inFlushPass = true;
  try {
    const user = getEnabledStudentUser();
    if (!user || !user.studentProfileId || !isOnline()) return;

    if (!getDraftKey()) {
      try {
        await fetchDraftKey();
      } catch {
        return;
      }
    }

    let cryptoKey: DraftCryptoKey | null = null;
    try {
      cryptoKey = await resolveCryptoKey(user.id);
    } catch {
      cryptoKey = null;
    }
    if (!cryptoKey) return;

    let allRecords: OutboxRecord[];
    try {
      allRecords = await getAllRecords();
      allRecords = await purgeExpiredRecords(allRecords, user.id);
    } catch (err) {
      emitSnapshot({
        ...snapshot,
        enabled: true,
        online: isOnline(),
        error: toUnavailableMessage(err),
      });
      return;
    }

    const ownRecords = allRecords
      .filter((record) => record.ownerUserId === user.id)
      .sort((a, b) => a.createdAt - b.createdAt);

    // Inside the exclusive flush lock, any lingering "sending" record was interrupted mid-flight.
    for (const record of ownRecords) {
      if (record.status === "sending") {
        record.status = "queued";
        await putRecord(record);
      }
    }

    const candidates = ownRecords.filter(
      (record) =>
        record.status === "queued" ||
        (targetId !== undefined && record.id === targetId && record.status === "failed"),
    );

    if (targetId !== undefined) {
      candidates.sort((a, b) => {
        if (a.id === targetId && b.id !== targetId) return -1;
        if (b.id === targetId && a.id !== targetId) return 1;
        return a.createdAt - b.createdAt;
      });
    }

    if (candidates.length === 0) {
      await refreshInternal(user);
      return;
    }

    for (const record of candidates) {
      const currentUser = getEnabledStudentUser();
      if (!currentUser || currentUser.id !== user.id || !currentUser.studentProfileId || !getDraftKey()) {
        break;
      }

      const latest = await getRecord(record.id);
      if (!latest || latest.ownerUserId !== user.id) {
        continue;
      }

      await putRecord({ ...latest, status: "sending" });
      await refreshInternal(user);

      let payload: unknown;
      try {
        payload = await decryptDraft(cryptoKey, latest, {
          id: latest.id,
          ownerUserId: user.id,
        });
      } catch {
        const current = await getRecord(latest.id);
        if (current) {
          await putRecord({ ...current, status: "unreadable" });
        }
        await refreshInternal(user);
        continue;
      }

      const endpoint =
        latest.kind === "case"
          ? `/api/students/${currentUser.studentProfileId}/case-logs`
          : `/api/students/${currentUser.studentProfileId}/procedure-logs`;

      let status = 200;

      try {
        await apiPost(endpoint, payload, { headers: { "Idempotency-Key": latest.id } });
        status = 201;
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          status = err.status;
        } else if (
          typeof err === "object" &&
          err !== null &&
          "status" in err &&
          typeof (err as { status: unknown }).status === "number"
        ) {
          status = (err as { status: number }).status;
        } else {
          status = 0;
        }
      }

      const outcome = classifySendResult(status);
      if (outcome === "sent") {
        await deleteRecord(latest.id);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent(OUTBOX_SENT_EVENT, { detail: { kind: latest.kind } }));
        }
        if (getEnabledStudentUser()?.id === user.id) {
          await refreshInternal(user);
        }
        continue;
      }

      const stillPresent = await getRecord(latest.id);
      if (!stillPresent) {
        if (getEnabledStudentUser()?.id === user.id) {
          await refreshInternal(user);
        }
        continue;
      }

      if (outcome === "retry" || outcome === "pause") {
        await putRecord({ ...stillPresent, status: "queued" });
        if (getEnabledStudentUser()?.id === user.id) {
          await refreshInternal(user);
        }
        break;
      }

      await putRecord({
        ...stillPresent,
        status: "failed",
        lastStatus: status,
        lastMessage: failureMessageForStatus(status),
      });
      if (getEnabledStudentUser()?.id === user.id) {
        await refreshInternal(user);
      }
    }
  } finally {
    inFlushPass = false;
  }
}

async function runLockedFlush(targetId?: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    await navigator.locks.request(FLUSH_LOCK_NAME, async () => {
      await runFlushPass(targetId);
    });
    return;
  }
  await runFlushPass(targetId);
}

/** Flushes queued outbox entries sequentially under a single-flight lock. */
export function flushOutbox(): Promise<void> {
  if (!getEnabledStudentUser()) return Promise.resolve();
  if (activeFlush) return activeFlush;
  activeFlush = runLockedFlush().finally(() => {
    activeFlush = null;
  });
  return activeFlush;
}

/** Sends a single queued or failed outbox record immediately. */
export async function sendNow(id: string): Promise<void> {
  if (!getEnabledStudentUser()) return;
  if (activeFlush) {
    await activeFlush.catch(() => {});
  }
  const promise = runLockedFlush(id).finally(() => {
    if (activeFlush === promise) {
      activeFlush = null;
    }
  });
  activeFlush = promise;
  await promise;
}

/** Deletes a single draft owned by the active student. */
export async function deleteDraft(id: string): Promise<void> {
  const user = getEnabledStudentUser();
  if (!user) return;
  const existing = await getRecord(id);
  if (existing && existing.ownerUserId === user.id) {
    await deleteRecord(id);
  }
  await refreshInternal(user);
}

/** Wipes all drafts on explicit sign-out for an enabled student session. */
export async function wipeAllDrafts(): Promise<void> {
  if (!getEnabledStudentUser()) return;
  await clearAllRecords();
  cachedKeyInfo = null;
  emitSnapshot({
    enabled: true,
    count: 0,
    online: isOnline(),
    hasKey: Boolean(getDraftKey()),
    error: null,
    records: [],
  });
}

/** Deletes drafts owned by other users whenever any real (non-demo, non-impersonated) account is active. */
export async function wipeDraftsOfOtherUsers(user: UserSession | null): Promise<void> {
  if (!user || user.isDemoMode || user.impersonated || user.testRoles) {
    return;
  }
  try {
    const allRecords = await getAllRecords();
    const toWipe = recordsToWipeOnUser(allRecords, user);
    if (toWipe.length === 0) {
      return;
    }
    for (const record of toWipe) {
      await deleteRecord(record.id);
    }
    if (snapshot.enabled && user.role === "student") {
      await refreshInternal(user);
    }
  } catch {
    // Non-student sessions have no outbox UI; swallow IndexedDB failures silently.
  }
}

/** Subscribes to real session activations so any other user's drafts are wiped on sign-in. */
export function installOutboxSessionWipe(): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const run = () => {
    void wipeDraftsOfOtherUsers(getCurrentUser());
  };
  run();
  window.addEventListener(SESSION_USER_CHANGED_EVENT, run);
  return () => {
    window.removeEventListener(SESSION_USER_CHANGED_EVENT, run);
  };
}

/** Counts active (non-expired) drafts belonging to the current student. */
export async function countDraftsForCurrentUser(): Promise<number> {
  const user = getEnabledStudentUser();
  if (!user) return 0;
  const now = Date.now();
  const records = await getAllRecords();
  return records.filter((record) => record.ownerUserId === user.id && !isExpired(record, now)).length;
}

/** Decrypts and returns the payload for one draft owned by the active student. */
export async function getDraftPayload<T = unknown>(id: string): Promise<T | null> {
  const user = getEnabledStudentUser();
  if (!user) return null;

  const record = await getRecord(id);
  if (!record || record.ownerUserId !== user.id || isExpired(record, Date.now())) {
    return null;
  }

  const cryptoKey = await resolveCryptoKey(user.id);
  if (!cryptoKey) return null;

  return decryptDraft<T>(cryptoKey, record, {
    id: record.id,
    ownerUserId: user.id,
  });
}

async function onSessionStart(user: UserSession): Promise<void> {
  try {
    const allRecords = await getAllRecords();
    if (getEnabledStudentUser()?.id !== user.id) return;
    const toWipe = recordsToWipeOnUser(allRecords, user);
    for (const record of toWipe) {
      await deleteRecord(record.id);
    }
    const wipedIds = new Set(toWipe.map((record) => record.id));
    await purgeExpiredRecords(
      allRecords.filter((record) => !wipedIds.has(record.id)),
      user.id,
    );
  } catch (err) {
    if (getEnabledStudentUser()?.id !== user.id) return;
    emitSnapshot({
      enabled: true,
      count: 0,
      online: isOnline(),
      hasKey: Boolean(getDraftKey()),
      error: toUnavailableMessage(err),
      records: [],
    });
    return;
  }

  if (getEnabledStudentUser()?.id !== user.id) return;

  if (!getDraftKey() && isOnline()) {
    try {
      await fetchDraftKey();
      return;
    } catch {
      // Leave hasKey false and fall through to refresh metadata state.
    }
  }

  if (getEnabledStudentUser()?.id !== user.id) return;
  await refreshInternal(user);
  if (getEnabledStudentUser()?.id === user.id && getDraftKey() && isOnline()) {
    void flushOutbox();
  }
}

function syncSessionIfChanged(): void {
  const rawUser = typeof window !== "undefined" ? getCurrentUser() : null;
  const nextKey = getSessionScopeKey(rawUser);
  if (nextKey === lastStartedUserKey) return;
  lastStartedUserKey = nextKey;

  const enabledUser = getEnabledStudentUser();
  if (!enabledUser) {
    resetDisabledSnapshot();
    return;
  }

  void onSessionStart(enabledUser);
}

function ensureOutboxStarted(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  const handleOnline = () => {
    const user = getEnabledStudentUser();
    if (!user) {
      emitSnapshot({ ...snapshot, online: true });
      return;
    }
    emitSnapshot({ ...snapshot, online: true });
    if (!getDraftKey()) {
      void fetchDraftKey().catch(() => {});
    } else {
      void flushOutbox();
    }
  };

  const handleOffline = () => {
    emitSnapshot({ ...snapshot, online: false });
  };

  const handleVisibility = () => {
    if (document.visibilityState !== "visible") return;
    const user = getEnabledStudentUser();
    if (!user || !isOnline()) return;
    if (!getDraftKey()) {
      void fetchDraftKey().catch(() => {});
    } else {
      void flushOutbox();
    }
  };

  const handleSessionChange = () => {
    syncSessionIfChanged();
  };

  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  document.addEventListener("visibilitychange", handleVisibility);
  window.addEventListener(SESSION_USER_CHANGED_EVENT, handleSessionChange);
  window.addEventListener(SESSION_CLEARED_EVENT, handleSessionChange);
  window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionChange);
  window.addEventListener(DEMO_SESSION_CHANGED_EVENT, handleSessionChange);

  window.setInterval(() => {
    if (
      getEnabledStudentUser() &&
      isOnline() &&
      snapshot.records.some((record) => record.status === "queued")
    ) {
      void flushOutbox();
    }
  }, FLUSH_INTERVAL_MS);
}

/** Subscribes a React component to the client outbox store and lifecycle. */
export function useOutbox() {
  const state = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  React.useEffect(() => {
    ensureOutboxStarted();
    syncSessionIfChanged();
  }, []);

  const flush = React.useCallback(() => flushOutbox(), []);
  const handleSendNow = React.useCallback((id: string) => sendNow(id), []);
  const handleRemove = React.useCallback((id: string) => deleteDraft(id), []);
  const refresh = React.useCallback(() => refreshOutbox(), []);

  return {
    ...state,
    flush,
    sendNow: handleSendNow,
    remove: handleRemove,
    refresh,
  };
}

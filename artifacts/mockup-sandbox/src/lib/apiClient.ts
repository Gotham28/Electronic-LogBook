import { clearSession, getToken, SESSION_EXPIRED_EVENT, SUBSCRIPTION_EXPIRED_EVENT } from './session';
import { handleDemoRequest } from './demoData';
import { ensureDemoDepartmentsLoaded } from './demoDepartments';
import type { VoiceLogExtractResponse } from '@workspace/api-zod';

// A 401 from these means wrong credentials, not an expired session.
const SESSION_CHECK_EXEMPT = ["/api/auth/login", "/api/auth/change-password", "/api/auth/logout"];

export class ApiError extends Error {
  public status: number;
  public data: any;

  constructor(status: number, message: string, data?: any) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

const API_BASE_URL = import.meta.env?.VITE_API_URL || "";

export const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504]);
export const GATEWAY_UNAVAILABLE_MESSAGE =
  "The server is waking up or temporarily unavailable. Please try again in a moment.";
export const NETWORK_UNAVAILABLE_MESSAGE =
  "Unable to reach the server right now. Please check your internet connection and try again.";
export const DEFAULT_GET_RETRY_DELAYS_MS = [500, 1100] as const;

export function isIdempotentMethod(method?: string): boolean {
  const normalized = (method || "GET").toUpperCase();
  return normalized === "GET" || normalized === "HEAD";
}

export function isRetryableGatewayStatus(status: number): boolean {
  return TRANSIENT_GATEWAY_STATUSES.has(status);
}

export function isTransientNetworkError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
    return false;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return false;
  }
  if (error instanceof TypeError) return true;
  if (error instanceof Error) {
    return /failed to fetch|load failed|networkerror|network request failed/i.test(error.message);
  }
  return false;
}

function looksLikeHtmlText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    /^<!doctype\b/i.test(trimmed) ||
    /^<html\b/i.test(trimmed) ||
    /<\/?(?:html|head|body|title|h1|p|div)\b/i.test(trimmed)
  );
}

export function sanitizeNonJsonErrorMessage(status: number, bodyText = ""): string {
  if (TRANSIENT_GATEWAY_STATUSES.has(status) || looksLikeHtmlText(bodyText)) {
    return GATEWAY_UNAVAILABLE_MESSAGE;
  }
  if (status >= 500) {
    return "The server encountered a temporary issue. Please try again in a moment.";
  }
  if (status === 404) {
    return "The requested service could not be found.";
  }
  return "Unexpected response from the server. Please try again.";
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface ArogyaAction { id: string; label: string; href: string }
// Mochi's department edits (task 4): a preview the HOD confirms, or a refusal. Mirrors
// artifacts/api-server/src/lib/arogya/department-action-schemas.ts.
export type MochiProposal =
  | { type: "label_set"; key: string; title: string; before: string; after: string; value: string; expected: number }
  | { type: "label_reset"; key: string; title: string; before: string; after: string; expected: number }
  | { type: "setting_set"; key: string; title: string; before: string; after: string; value: boolean; expected: boolean | null };
export type MochiRefusal =
  | { type: "hod_only"; key: string; title: string; settingsHref: string }
  | { type: "unsupported" };
export interface ArogyaAnswer {
  reply: string;
  kind: "help" | "diagnostic" | "clarification" | "unsupported";
  steps: string[];
  sources: Array<{ id: string; title: string }>;
  facts: Array<{ id: string; label: string; value: string | number | null }>;
  actions: ArogyaAction[];
  clarification?: { type: "workflow" | "student" | "appraisal_period" | "log"; choices?: Array<{ id: string; label: string }> };
  grounding?: { scope: "resident_logs"; logCount: number } | { scope: "department" };
  proposal?: MochiProposal;
  refusal?: MochiRefusal;
  checkedAt?: string;
  knowledgeVersion: string;
  capabilitySignature: string;
}
export interface MochiActionResult { auditId: string | null; before: string; after: string; undoable?: boolean }
export interface ArogyaContextResponse {
  mode: "legacy" | "v2";
  role: "student" | "professor" | "hod";
  departmentLabel: string;
  workflows: Array<{ id: string; title: string; available: boolean }>;
  actions: ArogyaAction[];
  knowledgeVersion: string;
  capabilitySignature: string;
}

if (!import.meta.env?.VITE_API_URL && import.meta.env?.PROD) {
  console.error("VITE_API_URL is not set — API requests will fail in production");
}

/**
 * Retrieves the JWT stored in sessionStorage after login.
 * Sent as an Authorization: Bearer header on every request so auth works
 * in all browsers (including Samsung Browser and Safari) regardless of
 * whether cross-site cookies are blocked.
 */
function getAuthToken(): string | null {
  return getToken();
}

async function fetchWithAuth(
  endpoint: string,
  options: RequestInit = {}
): Promise<any> {
  // --- DEMO MODE INTERCEPTION ---
  const userStr = typeof window !== "undefined" ? window.sessionStorage.getItem("elogbook-user") : null;
  if (userStr && endpoint !== "/api/announcements/public-current") {
    let demoUser: any = null;
    try {
      demoUser = JSON.parse(userStr);
    } catch { /* Ignore a stale malformed session and let normal auth handle it. */ }
    if (demoUser?.isDemoMode) {
      await ensureDemoDepartmentsLoaded();
      let body: unknown;
      try {
        body = options.body ? JSON.parse(options.body as string) : undefined;
      } catch {
        throw new ApiError(400, "Invalid request body");
      }
      return handleDemoRequest(options.method || "GET", endpoint, body);
    }
  }
  // ------------------------------

  const url = `${API_BASE_URL}${endpoint}`;
  
  const headers = new Headers(options.headers || {});

  // Send JWT as Bearer token — works in all browsers regardless of cookie policy
  const token = typeof window !== "undefined" ? getAuthToken() : null;
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  // Automatically set Content-Type to JSON for requests with body, if not already set
  if (options.method && !["GET", "HEAD"].includes(options.method) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const canRetry = isIdempotentMethod(options.method);
  const maxRetries = canRetry ? DEFAULT_GET_RETRY_DELAYS_MS.length : 0;

  let response!: Response;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    try {
      response = await fetch(url, {
        credentials: "include", // kept for backward compat in browsers that do support cookies
        ...options,
        headers,
      });
    } catch (err) {
      if (attempt < maxRetries && canRetry && isTransientNetworkError(err) && !options.signal?.aborted) {
        await waitWithSignal(DEFAULT_GET_RETRY_DELAYS_MS[attempt], options.signal ?? undefined);
        continue;
      }
      if (isTransientNetworkError(err)) {
        throw new ApiError(0, NETWORK_UNAVAILABLE_MESSAGE, null);
      }
      throw err;
    }

    if (!response.ok && attempt < maxRetries && canRetry && isRetryableGatewayStatus(response.status) && !options.signal?.aborted) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancel errors before retrying.
      }
      await waitWithSignal(DEFAULT_GET_RETRY_DELAYS_MS[attempt], options.signal ?? undefined);
      continue;
    }

    break;
  }

  if (!response.ok) {
    let errorData;
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      const text = await response.text().catch(() => "");
      throw new ApiError(response.status, sanitizeNonJsonErrorMessage(response.status, text), null);
    }

    try {
      errorData = await response.json();
    } catch {
      // Not JSON, ignore
    }
    // A cancellable request can finish after the active account changes.
    const requestIsCurrent = !options.signal || (!options.signal.aborted && getAuthToken() === token);
    const usedSessionToken = token && headers.get("Authorization") === `Bearer ${token}`;
    if (response.status === 402 && errorData?.code === "subscription_expired") {
      if (usedSessionToken && !options.signal?.aborted && getAuthToken() === token) {
        window.dispatchEvent(new CustomEvent(SUBSCRIPTION_EXPIRED_EVENT));
      }
      throw new ApiError(402, "Your subscription has expired. Renew to make changes to your logbook.", errorData);
    }
    const rawMessage = typeof errorData?.message === "string" ? errorData.message : "";
    const errorMessage =
      rawMessage && !looksLikeHtmlText(rawMessage)
        ? rawMessage
        : isRetryableGatewayStatus(response.status)
          ? GATEWAY_UNAVAILABLE_MESSAGE
          : (response.statusText || "An API error occurred");
    if (response.status === 401 && usedSessionToken && requestIsCurrent && !SESSION_CHECK_EXEMPT.some((path) => endpoint.startsWith(path))) {
      clearSession();
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(response.status, errorMessage, errorData);
  }

  // Allow empty responses (e.g. 204 No Content)
  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    const text = await response.text().catch(() => "");
    throw new ApiError(response.status, sanitizeNonJsonErrorMessage(response.status, text), null);
  }

  return response.json();
}

export function apiGet<T = any>(path: string, options?: RequestInit): Promise<T> {
  return fetchWithAuth(path, { ...options, method: "GET" });
}

/** Fetch /api/auth/me with an explicit bearer token without touching stored session state. */
export async function fetchMeWithToken(token: string): Promise<any> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/auth/me`, {
      method: "GET",
      credentials: "omit",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (err) {
    if (isTransientNetworkError(err)) {
      throw new ApiError(0, NETWORK_UNAVAILABLE_MESSAGE, null);
    }
    throw err;
  }

  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    if (!contentType.includes("application/json")) {
      const text = await response.text().catch(() => "");
      throw new ApiError(response.status, sanitizeNonJsonErrorMessage(response.status, text), null);
    }
    let errorData;
    try {
      errorData = await response.json();
    } catch {
      // Not JSON, ignore
    }
    const rawMessage = typeof errorData?.message === "string" ? errorData.message : "";
    const errorMessage =
      rawMessage && !looksLikeHtmlText(rawMessage)
        ? rawMessage
        : isRetryableGatewayStatus(response.status)
          ? GATEWAY_UNAVAILABLE_MESSAGE
          : (response.statusText || "An API error occurred");
    throw new ApiError(response.status, errorMessage, errorData);
  }

  if (!contentType.includes("application/json")) {
    const text = await response.text().catch(() => "");
    throw new ApiError(response.status, sanitizeNonJsonErrorMessage(response.status, text), null);
  }

  return response.json();
}

export function apiPost<T = any>(path: string, body?: any, options?: RequestInit): Promise<T> {
  return fetchWithAuth(path, {
    ...options,
    method: "POST",
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function apiPatch<T = any>(path: string, body?: any, options?: RequestInit): Promise<T> {
  return fetchWithAuth(path, {
    ...options,
    method: "PATCH",
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function apiDelete<T = any>(path: string, options?: RequestInit): Promise<T> {
  return fetchWithAuth(path, { ...options, method: "DELETE" });
}

/** PUT raw file bytes (Bearer auth via fetchWithAuth). The server detects the real type from the bytes. */
export function apiPutFile<T = any>(path: string, file: Blob, fileName: string): Promise<T> {
  return uploadFile(path, file, fileName, "PUT");
}

export function apiPostFile<T>(
  path: string,
  file: File,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  return uploadFile(path, file, file.name, "POST", extraHeaders);
}

function uploadFile<T>(
  path: string,
  file: Blob,
  fileName: string,
  method: "PUT" | "POST",
  extraHeaders?: Record<string, string>,
): Promise<T> {
  return fetchWithAuth(path, {
    method,
    body: file,
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(fileName),
      ...extraHeaders,
    },
  });
}

/**
 * POST raw binary audio bytes for Voice Input AI logging.
 * Rejects demo mode prior to request dispatch to prevent JSON.parse on Blob.
 */
export function apiPostAudio<T = VoiceLogExtractResponse>(
  path: string,
  audio: Blob,
  options?: { signal?: AbortSignal }
): Promise<T> {
  const userStr = typeof window !== "undefined" ? window.sessionStorage.getItem("elogbook-user") : null;
  if (userStr) {
    let demoUser: any = null;
    try {
      demoUser = JSON.parse(userStr);
    } catch {
      // Ignore
    }
    if (demoUser?.isDemoMode) {
      throw new ApiError(400, "Voice AI logging is not available in demo mode.");
    }
  }

  return fetchWithAuth(path, {
    method: "POST",
    body: audio,
    signal: options?.signal,
    headers: {
      "Content-Type": audio.type || "application/octet-stream",
    },
  });
}

/** GET a binary response as a Blob. Auth is header-based, so a plain link cannot be used to view files. */
export async function apiGetBlob(path: string): Promise<Blob> {
  const headers = new Headers();
  const token = getAuthToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { credentials: "include", headers });
  } catch (err) {
    if (isTransientNetworkError(err)) {
      throw new ApiError(0, NETWORK_UNAVAILABLE_MESSAGE, null);
    }
    throw err;
  }
  if (!response.ok) {
    let message = response.statusText || "An API error occurred";
    try { message = (await response.json())?.message || message; } catch { /* not JSON */ }
    if (response.status === 401 && token) {
      clearSession();
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(response.status, message, null);
  }
  return response.blob();
}

async function openProtectedFile(apiPath: string): Promise<void> {
  // Open the tab synchronously (inside the click) so popup blockers allow it, then point it at the blob.
  // window.open(..., "noopener") returns null, which would lose the tab handle; clearing opener on the
  // blank tab gives the same isolation (the opened page cannot reach back to this one).
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  try {
    const blob = await apiGetBlob(apiPath);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** Fetch a certificate file with the caller's credentials and open it in a new tab. Throws on failure. */
export function openCertificateFile(studentId: number | string, certId: string): Promise<void> {
  return openProtectedFile(`/api/students/${studentId}/certifications/${certId}/file`);
}

/** Fetch a case log photo with the caller's credentials and open it in a new tab. Throws on failure. */
export function openCaseLogPhoto(studentId: number | string, logId: number | string): Promise<void> {
  return openProtectedFile(`/api/students/${studentId}/case-logs/${logId}/file`);
}

/** Fetch a conference photo with the caller's credentials and open it in a new tab. Throws on failure. */
export function openConferenceFile(studentId: number | string, logId: number | string): Promise<void> {
  return openProtectedFile(`/api/students/${studentId}/conference-logs/${logId}/file`);
}

export type NameChangeEmailStatus = "queued" | "processing" | "waiting_for_hod" | "waiting_for_subject"
  | "waiting_for_configuration" | "accepted" | "needs_attention" | "cancelled" | "suppressed_test";

export type OwnProfile = {
  user: {
    id: number; fullName: string; email: string; role: string;
    departmentId: number | null; departmentName: string | null;
  };
  student: null | {
    id: number; registrationNumber: string | null; kuhsId: string; batch: string | null; dateOfJoining: string | null;
    councilRegistrationNumber?: string | null; contactPhone?: string | null; coGuideId?: number | null; coGuideName?: string | null;
    declarationAcceptedAt?: string | null; declarationText?: string | null;
  };
  capabilities: { canEditName: boolean; readOnlyReason: "impersonation" | "demo" | null; extendedStudentProfile?: boolean };
};

export type OwnNameHistoryItem = {
  id: string; previousName: string; newName: string; changedAt: string;
  source: "self_service" | "admin_roster"; notificationId: string | null; emailStatus: NameChangeEmailStatus | null;
};

export type NameChangeNotice = {
  id: string; previousName: string; newName: string; createdAt: string; readAt: string | null;
  subjectUserId: number; studentProfileId: number; currentStudentName: string;
  registrationNumber: string | null; kuhsId: string; departmentName: string; detailHref: string;
  emailStatus: NameChangeEmailStatus | null;
};

export type NameChangeNoticePage = { items: NameChangeNotice[]; unreadCount: number; hasMore: boolean; nextCursor: string | null };

export function getOwnProfile(): Promise<OwnProfile> { return apiGet("/api/profile"); }
export function updateOwnName(fullName: string, expectedFullName: string): Promise<{
  changed: boolean; profile: OwnProfile; session: import("./session").UserSession;
  change: { id: string; previousName: string; newName: string; changedAt: string } | null;
  notification: { id: string; inAppSaved: true; emailStatus: NameChangeEmailStatus } | null;
}> {
  return apiPatch("/api/profile", { fullName, expectedFullName });
}
export function updateOwnDateOfJoining(dateOfJoining: string): Promise<{
  changed: boolean; profile: OwnProfile;
}> {
  return apiPatch("/api/profile/date-of-joining", { dateOfJoining });
}
export function updateOwnExtendedProfile(data: { councilRegistrationNumber?: string | null; contactPhone?: string | null }): Promise<{
  changed: boolean; profile: OwnProfile;
}> {
  return apiPatch("/api/profile/extended", data);
}
export function acceptStudentDeclaration(): Promise<{
  changed: boolean; profile: OwnProfile;
}> {
  return apiPost("/api/profile/declaration", { accepted: true });
}
export function getOwnNameHistory(cursor?: string): Promise<{ items: OwnNameHistoryItem[]; hasMore: boolean; nextCursor: string | null }> {
  return apiGet("/api/profile/name-history" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
}
export function getNameChangeNotifications(options: { cursor?: string; unreadOnly?: boolean } = {}): Promise<NameChangeNoticePage> {
  const query = new URLSearchParams();
  if (options.cursor) query.set("cursor", options.cursor);
  if (options.unreadOnly !== undefined) query.set("unreadOnly", String(options.unreadOnly));
  return apiGet("/api/notifications/name-changes" + (query.size ? "?" + query.toString() : ""));
}
export type NameChangeNoticeDetail = NameChangeNotice & {
  changedAt: string; subjectUserId: number; studentProfileId: number; currentStudentName: string;
  source: "self_service"; readByUserId: number | null;
};
export function getNameChangeNotification(id: string): Promise<NameChangeNoticeDetail> {
  return apiGet("/api/notifications/name-changes/" + encodeURIComponent(id));
}
export function markNameChangeNotificationRead(id: string): Promise<{ id: string; readAt: string; readByUserId: number; unreadCount: number }> {
  return apiPost("/api/notifications/name-changes/" + encodeURIComponent(id) + "/read", {});
}

export type AdminDepartment = {
  id: number;
  name: string;
  code: string;
  collegeId: number;
  hod: { id: number; fullName: string; email: string } | null;
  facultyCount?: number;
  residentCount?: number;
  pendingCount?: number;
  completionPolicy: { version: number; state: "draft" | "published" | "suspended" } | null;
  mirrorDepartmentId: number | null;
  mirrorDepartmentName: string | null;
  mirrorHod: { id: number; fullName: string; email: string } | null;
  mirrorCode: string | null;
  mirrorDefaultEmails?: { hod: string; professor: string; student: string } | null;
  mirrorAmbiguous?: boolean;
};

export type AdminUserRow = {
  id: number;
  fullName: string;
  email: string;
  role: string;
  status: string;
};

export type AdminCollege = { id: number; name: string; acceptingRegistrations: boolean };
export type AdminConfigurationSource = { id: number; name: string; code: string; collegeId: number; collegeName: string };

function adminCollegePath(path: string): string {
  const collegeId = Number(sessionStorage.getItem("admin.selectedCollegeId"));
  if (!Number.isSafeInteger(collegeId) || collegeId <= 0) throw new Error("Select a college before managing its departments");
  return `${path}${path.includes("?") ? "&" : "?"}collegeId=${collegeId}`;
}

export function getAdminColleges(): Promise<AdminCollege[]> {
  return apiGet("/api/superadmin/colleges");
}

export function getAdminConfigurationSources(): Promise<AdminConfigurationSource[]> {
  return apiGet("/api/superadmin/configuration-sources");
}

export function createAdminCollege(data: { name: string; acceptingRegistrations: boolean }) {
  return apiPost<AdminCollege>("/api/superadmin/colleges", data);
}

export function deleteAdminCollege(id: number): Promise<{ message: string }> {
  return apiDelete(`/api/superadmin/colleges/${id}`);
}

export function updateAdminCollege(id: number, data: { name: string; acceptingRegistrations: boolean }) {
  return apiPatch<AdminCollege>(`/api/superadmin/colleges/${id}`, data);
}

export function getAdminDepartments(collegeId: number): Promise<AdminDepartment[]> {
  return apiGet(`/api/superadmin/departments?collegeId=${collegeId}`);
}

export function createAdminDepartment(data: { setup: { collegeId: number; copyFromDepartmentId?: number; name: string; code: string; description?: string; hod?: { fullName: string; email: string } } }) {
  return apiPost("/api/superadmin/departments", data);
}

export function appointAdminHod(departmentId: number, data: { fullName: string; email: string }) {
  return apiPost(adminCollegePath(`/api/superadmin/departments/${departmentId}/appoint-hod`), data);
}

export function getAdminDepartmentRoster(id: number): Promise<AdminUserRow[]> {
  return apiGet(adminCollegePath(`/api/superadmin/departments/${id}/roster`));
}

export function updateAdminDepartmentUserName(departmentId: number, userId: number, fullName: string): Promise<AdminUserRow> {
  return apiPatch(adminCollegePath(`/api/superadmin/departments/${departmentId}/users/${userId}/name`), { fullName });
}

export function replaceAdminHod(departmentId: number, incomingUserId: number) {
  return apiPost(adminCollegePath(`/api/superadmin/departments/${departmentId}/replace-hod`), { incomingUserId });
}

export function createAdminFaculty(departmentId: number, data: { fullName: string; email: string }) {
  return apiPost(adminCollegePath(`/api/superadmin/departments/${departmentId}/faculty`), data);
}

export function createAdminStudent(departmentId: number, data: { fullName: string; email: string; password: string; registrationNumber: string; batch: string; dateOfJoining: string; kuhsId: string; approvalMode: "hod" | "automatic" }): Promise<{
  message: string;
  student: { id: number; fullName: string; email: string; departmentId: number; status: "approved" | "pending" };
  approvalMode: "hod" | "automatic";
  approvalFallback: "no_active_hod" | null;
  hodEmailAccepted: boolean | null;
}> {
  return apiPost(adminCollegePath(`/api/superadmin/departments/${departmentId}/students`), data);
}

export function deactivateAdminUser(userId: number) {
  return apiPost(adminCollegePath(`/api/superadmin/users/${userId}/deactivate`));
}

export function reactivateAdminUser(userId: number) {
  return apiPost(adminCollegePath(`/api/superadmin/users/${userId}/reactivate`), {});
}

export function hardDeleteAdminUser(userId: number): Promise<{ message: string; deletedRecords?: Record<string, number> }> {
  return apiDelete(adminCollegePath(`/api/superadmin/users/${userId}/hard`));
}

export function impersonateAdminUser(userId: number) {
  return apiPost(adminCollegePath(`/api/superadmin/users/${userId}/impersonate`));
}

export type RestoreTestFacultyResult = {
  status: "created" | "already_present";
  mirrorDepartmentId: number;
  professor: {
    id: number;
    fullName: string;
    email: string;
    status: string;
  };
};

export function backfillTestDepartments(collegeId: number): Promise<{ provisioned: number[]; skipped: number[]; failed: { departmentId: number; message: string }[] }> {
  return apiPost("/api/superadmin/departments/backfill-test-departments", { collegeId });
}

export function restoreTestFaculty(
  departmentId: number,
  expectedMirrorDepartmentId?: number,
): Promise<RestoreTestFacultyResult> {
  return apiPost(
    adminCollegePath(`/api/superadmin/departments/${departmentId}/restore-test-faculty`),
    expectedMirrorDepartmentId !== undefined ? { expectedMirrorDepartmentId } : {},
  );
}

export function createAdminTestAccount(
  departmentId: number,
  role: "student" | "professor",
): Promise<{ user: { id: number; fullName: string; email: string; role: "student" | "professor"; status: string } }> {
  return apiPost(
    adminCollegePath(`/api/superadmin/departments/${departmentId}/test-accounts`),
    { role },
  );
}

export function resetTestCredentials(
  departmentId: number,
  expectedMirrorDepartmentId?: number,
): Promise<{ mirrorCode: string }> {
  return apiPost(
    adminCollegePath(`/api/superadmin/departments/${departmentId}/reset-test-credentials`),
    expectedMirrorDepartmentId !== undefined ? { expectedMirrorDepartmentId } : {},
  );
}

export function deleteAdminDepartment(id: number) {
  return apiDelete(adminCollegePath(`/api/superadmin/departments/${id}`));
}

// Support Tickets
export type SupportTicketCategory = "login_issue" | "bug" | "feature_request" | "other";
export type SupportTicketStatus = "open" | "in_progress" | "resolved";
export type SupportEmailStatus = "pending" | "sent" | "failed";

export interface SupportTicket {
  id: number;
  referenceCode: string;
  name: string | null;
  email: string | null;
  phone?: string | null;
  category: SupportTicketCategory;
  message: string;
  pageUrl: string | null;
  userAgent: string | null;
  userId: number | null;
  status: SupportTicketStatus;
  adminNotes: string | null;
  emailStatus: SupportEmailStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  userFullName?: string | null;
  userEmail?: string | null;
  userRole?: string | null;
  departmentName?: string | null;
}

export interface SupportTicketListResponse {
  tickets: SupportTicket[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface SubmitSupportTicketPayload {
  category: SupportTicketCategory;
  message: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  pageUrl?: string | null;
  userAgent?: string | null;
  honeypot?: string | null;
}

// Mochi's department edits. The department is never sent: the server uses the signed-in HOD's own.
export function applyMochiAction(proposal: MochiProposal): Promise<MochiActionResult> {
  const body = proposal.type === "label_reset"
    ? { type: proposal.type, key: proposal.key, expected: proposal.expected }
    : { type: proposal.type, key: proposal.key, value: proposal.value, expected: proposal.expected };
  return apiPost<MochiActionResult>("/api/arogya/actions/apply", body);
}
export function undoMochiAction(auditId: string): Promise<MochiActionResult> {
  return apiPost<MochiActionResult>(`/api/arogya/actions/${encodeURIComponent(auditId)}/undo`, {});
}

export function updateStudentDateOfJoining(userId: number, dateOfJoining: string) {
  return apiPatch<{ id: number; dateOfJoining: string }>(`/api/admin/students/${userId}/date-of-joining`, { dateOfJoining });
}

export function submitSupportTicket(data: SubmitSupportTicketPayload): Promise<{ referenceCode: string }> {
  return apiPost<{ referenceCode: string }>("/api/support/tickets", data);
}

export function getAdminSupportTickets(params?: {
  status?: SupportTicketStatus | "all";
  page?: number;
  limit?: number;
}): Promise<SupportTicketListResponse> {
  const query = new URLSearchParams();
  if (params?.status && params.status !== "all") query.set("status", params.status);
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));
  const queryString = query.toString();
  return apiGet<SupportTicketListResponse>(`/api/superadmin/support/tickets${queryString ? `?${queryString}` : ""}`);
}

export function getAdminOpenSupportTicketsCount(): Promise<{ count: number }> {
  return apiGet<{ count: number }>("/api/superadmin/support/tickets/count-open");
}

export function updateAdminSupportTicket(
  id: number,
  data: { status?: SupportTicketStatus; adminNotes?: string | null }
): Promise<SupportTicket> {
  return apiPatch<SupportTicket>(`/api/superadmin/support/tickets/${id}`, data);
}

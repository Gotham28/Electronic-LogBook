import * as React from "react";
import type { AcademicLogbookProfile } from "@/lib/academic-logbook";
import { categorySections, logbookCategory } from "@/lib/academic-navigation";
import type { DepartmentConfig } from "@/lib/department-context";
import { getCurrentUser } from "@/lib/session";

export const CREATE_INTENT_PARAM = "create";
export const LOG_CREATE_INTENT_EVENT = "elogbook:log-create-intent";
const CREATE_INTENT_STATE_KEY = "__elogbookCreateIntentScope";
const CREATE_RETURN_STATE_KEY = "__elogbookCreateReturn";
let nextCreateReturnToken = 0;

export type LogCreateActionId =
  | "case"
  | "procedure"
  | "clinical-work"
  | "academic"
  | "conference"
  | "posting"
  | "award"
  | "certification"
  | "thesis"
  | "milestone-thesis"
  | "milestone-certification"
  | "psychiatry-entry";

export const ALLOWLISTED_LOG_CREATE_ACTIONS: readonly LogCreateActionId[] = [
  "case",
  "procedure",
  "clinical-work",
  "academic",
  "conference",
  "posting",
  "award",
  "certification",
  "thesis",
  "milestone-thesis",
  "milestone-certification",
];

export interface LogCreateEligibilityContext {
  action: LogCreateActionId;
  targetPath: string;
  isStudent: boolean;
  config: DepartmentConfig | null | undefined;
  demoMode?: boolean;
  academicLogbook?: AcademicLogbookProfile | null;
  academics?: ReadonlyArray<{ value: string }>;
  clinicalWorkCategoriesCount?: number;
}

export interface LogCreateScope {
  userId: number;
  studentProfileId: number | null;
  role: string;
  departmentId: number | null;
  demoMode: boolean;
}

interface StoredCreateIntentMeta {
  action: LogCreateActionId;
  scope: LogCreateScope;
}

export function hasSelectableAcademicOptions(
  academicLogbook: AcademicLogbookProfile | null | undefined,
  academics: ReadonlyArray<{ value: string }> = [],
  categoryId?: string,
): boolean {
  const category = logbookCategory(academicLogbook, categoryId);
  if (categoryId && !category) return false;
  const sections = categorySections(academicLogbook, categoryId);
  const hasConfiguredOption = academics.some(
    (option) =>
      (!categoryId || Boolean(category?.sectionValues.includes(option.value))) &&
      !academicLogbook?.sections.some((section) => section.value === option.value && section.archived),
  );
  if (hasConfiguredOption) return true;
  return sections.some((section) => !academics.some((option) => option.value === section.value));
}

export function getCurrentLogCreateScope(): LogCreateScope | null {
  if (typeof window === "undefined") return null;
  const user = getCurrentUser();
  if (!user) return null;
  return {
    userId: user.id,
    studentProfileId: user.studentProfileId ?? null,
    role: user.role,
    departmentId: user.departmentId ?? null,
    demoMode: Boolean(user.isDemoMode),
  };
}

function isValidLogCreateScope(value: unknown): value is LogCreateScope {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.userId === "number" &&
    (candidate.studentProfileId === null || typeof candidate.studentProfileId === "number") &&
    typeof candidate.role === "string" &&
    (candidate.departmentId === null || typeof candidate.departmentId === "number") &&
    typeof candidate.demoMode === "boolean"
  );
}

function scopesMatch(expected: LogCreateScope, actual: LogCreateScope | null): boolean {
  if (!actual) return false;
  return (
    expected.userId === actual.userId &&
    expected.studentProfileId === actual.studentProfileId &&
    expected.role === actual.role &&
    expected.departmentId === actual.departmentId &&
    expected.demoMode === actual.demoMode
  );
}

function readStoredCreateIntentMeta(state: unknown): StoredCreateIntentMeta | null {
  if (!state || typeof state !== "object") return null;
  const rawMeta = (state as Record<string, unknown>)[CREATE_INTENT_STATE_KEY];
  if (!rawMeta || typeof rawMeta !== "object") return null;
  const meta = rawMeta as Record<string, unknown>;
  const action = typeof meta.action === "string" ? meta.action : null;
  if (!isAllowlistedLogCreateAction(action)) return null;
  if (!isValidLogCreateScope(meta.scope)) return null;
  return { action, scope: meta.scope };
}

function withoutCreateIntentMeta(state: unknown): unknown {
  if (!state || typeof state !== "object" || !(CREATE_INTENT_STATE_KEY in state)) {
    return state;
  }
  const rest = { ...(state as Record<string, unknown>) };
  delete rest[CREATE_INTENT_STATE_KEY];
  return Object.keys(rest).length > 0 ? rest : null;
}

export const LEGACY_LOG_LIST_PATHS: readonly string[] = [
  "/cases",
  "/procedures",
  "/clinical-works",
  "/academics",
  "/conferences",
  "/postings",
  "/awards",
  "/certifications",
  "/thesis",
  "/milestones",
];

/** The phone Logbook tab: where closing a form lands instead of an old list page. */
export const LOG_RETURN_FALLBACK_PATH = "/logbook";

export function isLegacyLogListPath(pathname: string): boolean {
  return LEGACY_LOG_LIST_PATHS.includes(pathname) || pathname.startsWith("/academics/");
}

/**
 * A return path is an in-app absolute path on a different page than the create target.
 * Any create/draft params are dropped so returning never re-opens the form.
 */
export function normalizeCreateReturnPath(value: unknown, targetPath: string): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  let parsed: URL;
  try {
    parsed = new URL(value, "http://return.invalid");
  } catch {
    return null;
  }
  if (parsed.origin !== "http://return.invalid") return null;
  if (isLegacyLogListPath(parsed.pathname)) return LOG_RETURN_FALLBACK_PATH;
  if (parsed.pathname === targetPath) return null;
  parsed.searchParams.delete(CREATE_INTENT_PARAM);
  parsed.searchParams.delete("draft");
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function readCreateReturnFromHistory(
  action: LogCreateActionId,
  targetPath: string,
): string | null {
  if (typeof window === "undefined") return null;
  return readValidatedCreateReturnEntry(action, targetPath, window)?.returnTo ?? null;
}

export function attachCreateIntentScopeToHistory(
  action: LogCreateActionId,
  scope: LogCreateScope,
  returnTo?: string,
): void {
  if (typeof window === "undefined") return;
  const baseState =
    window.history.state && typeof window.history.state === "object"
      ? { ...(window.history.state as Record<string, unknown>) }
      : {};
  delete baseState[CREATE_RETURN_STATE_KEY];
  const nextState: Record<string, unknown> = {
    ...baseState,
    [CREATE_INTENT_STATE_KEY]: { action, scope } satisfies StoredCreateIntentMeta,
  };
  const targetPath = window.location.pathname;
  const safeReturn =
    returnTo !== undefined && isValidLogCreateAction(action) && scope.role === "student"
      ? normalizeCreateReturnPath(returnTo, targetPath)
      : null;
  if (safeReturn) {
    // `fallback` marks a legacy list page replaced by the Logbook tab: the previous history entry is not the destination.
    const fallback = returnTo !== undefined && isLegacyLogListPath(new URL(returnTo, "http://return.invalid").pathname);
    nextState[CREATE_RETURN_STATE_KEY] = {
      action,
      targetPath,
      returnTo: safeReturn,
      fallback,
      scope,
      token: String(++nextCreateReturnToken),
    };
  }
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.history.replaceState(nextState, "", currentUrl);
}

function isRouteActionEligible(
  action: LogCreateActionId,
  targetPath: string,
  features: Record<string, boolean>,
  demoMode: boolean,
  clinicalWorkCategoriesCount: number,
  academicsFirstMode: boolean,
): boolean {
  switch (action) {
    case "case":
      return targetPath === "/cases" && !features.hideCaseLogs;
    case "procedure":
      return targetPath === "/procedures" && !features.hideProcedureLogs;
    case "clinical-work":
      return (
        targetPath === "/clinical-works" &&
        Boolean(features.clinicalWorks) &&
        clinicalWorkCategoriesCount > 0 &&
        (!academicsFirstMode || demoMode)
      );
    case "academic":
      return targetPath === "/academics" || targetPath.startsWith("/academics/");
    case "conference":
      return targetPath === "/conferences" && Boolean(features.attendedConferences);
    case "posting":
      return targetPath === "/postings" && !features.hidePostings;
    case "award":
      return targetPath === "/awards" && Boolean(features.awards) && (!academicsFirstMode || Boolean(features.academicsFirstInNav));
    case "certification":
      return targetPath === "/certifications";
    case "thesis":
      return targetPath === "/thesis";
    case "milestone-thesis":
    case "milestone-certification":
      return targetPath === "/milestones";
    case "psychiatry-entry":
      // Psychiatry entries open their own /new route; the registry gates them on the psychiatryWorkspace flag.
      return false;
  }
}

export function isLogCreateEligible({
  action,
  targetPath,
  isStudent,
  config,
  demoMode = false,
  academicLogbook,
  academics = [],
  clinicalWorkCategoriesCount = 0,
}: LogCreateEligibilityContext): boolean {
  if (!isStudent || !config) return false;
  const features = config.enabledFeatures ?? {};

  if (academicLogbook?.navigationCategories?.length) {
    const allowedProfileRoutes = new Set<string>(["/certifications"]);
    for (const category of academicLogbook.navigationCategories) {
      if (hasSelectableAcademicOptions(academicLogbook, academics, category.id)) {
        allowedProfileRoutes.add(`/academics/${category.id}`);
      }
      for (const related of category.relatedPages ?? []) {
        allowedProfileRoutes.add(related.href);
      }
    }
    if (!allowedProfileRoutes.has(targetPath)) {
      return false;
    }
    if (action === "academic") {
      if (targetPath.startsWith("/academics/")) {
        const categoryId = targetPath.slice("/academics/".length);
        return hasSelectableAcademicOptions(academicLogbook, academics, categoryId);
      }
      if (targetPath === "/academics") {
        return hasSelectableAcademicOptions(academicLogbook, academics);
      }
      return false;
    }
    return isRouteActionEligible(action, targetPath, features, demoMode, clinicalWorkCategoriesCount, false);
  }

  if (action === "academic") {
    return targetPath === "/academics" && hasSelectableAcademicOptions(academicLogbook, academics);
  }
  if (action === "thesis" || action === "certification") {
    if (!features.splitThesisAndCertifications) return false;
  }
  if (action === "milestone-thesis" || action === "milestone-certification") {
    if (features.splitThesisAndCertifications) return false;
  }
  if (action === "award" && !features.academicsFirstInNav) {
    return false;
  }

  return isRouteActionEligible(
    action,
    targetPath,
    features,
    demoMode,
    clinicalWorkCategoriesCount,
    Boolean(features.academicsFirstInNav),
  );
}

export function isAllowlistedLogCreateAction(value: string | null | undefined): value is LogCreateActionId {
  return typeof value === "string" && (ALLOWLISTED_LOG_CREATE_ACTIONS as readonly string[]).includes(value);
}

function isValidLogCreateAction(value: string | null | undefined): value is LogCreateActionId {
  return value === "psychiatry-entry" || isAllowlistedLogCreateAction(value);
}

export function buildCreateIntentHref(baseHref: string, action: LogCreateActionId): string {
  const hashIndex = baseHref.indexOf("#");
  const pathAndQuery = hashIndex === -1 ? baseHref : baseHref.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : baseHref.slice(hashIndex);
  const queryIndex = pathAndQuery.indexOf("?");
  const pathname = queryIndex === -1 ? pathAndQuery : pathAndQuery.slice(0, queryIndex);
  const search = queryIndex === -1 ? "" : pathAndQuery.slice(queryIndex + 1);
  const params = new URLSearchParams(search);
  params.set(CREATE_INTENT_PARAM, action);
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

export function dispatchLogCreateIntent(action: LogCreateActionId, href: string, scope?: LogCreateScope | null): void {
  if (typeof window === "undefined") return;
  const targetPath = href.split(/[?#]/, 1)[0];
  window.dispatchEvent(
    new CustomEvent<{ action: LogCreateActionId; href: string; targetPath: string; scope?: LogCreateScope | null }>(LOG_CREATE_INTENT_EVENT, {
      detail: { action, href, targetPath, scope },
    }),
  );
}

export function consumeLogCreateIntent(
  allowedActions: readonly LogCreateActionId[],
  expectedPath?: string,
): LogCreateActionId | null {
  if (typeof window === "undefined") return null;
  if (expectedPath && window.location.pathname !== expectedPath) {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  const raw = params.get(CREATE_INTENT_PARAM);
  if (!isAllowlistedLogCreateAction(raw) || !allowedActions.includes(raw)) {
    return null;
  }
  const meta = readStoredCreateIntentMeta(window.history.state);
  const scopeAllowed = !meta || (meta.action === raw && scopesMatch(meta.scope, getCurrentLogCreateScope()));
  params.delete(CREATE_INTENT_PARAM);
  const nextSearch = params.toString();
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(withoutCreateIntentMeta(window.history.state), "", nextUrl);
  return scopeAllowed ? raw : null;
}

export interface UseLogCreateIntentOptions {
  targetPath: string;
  ready?: boolean;
  eligible?: boolean;
  isActionEligible?: (action: LogCreateActionId) => boolean;
  /** The page's create form/dialog open state. When given, closing the form returns the user to where they came from. */
  open?: boolean;
}

export interface ReturnLocationLike {
  pathname: string;
  search: string;
  hash: string;
}

export interface ReturnHistoryLike {
  state: unknown;
  back: () => void;
  replaceState: (data: any, unused: string, url?: string | URL | null) => void;
}

export interface ReturnWindowLike {
  location: ReturnLocationLike;
  history: ReturnHistoryLike;
  dispatchEvent: (event: Event) => boolean;
  sessionStorage?: Pick<Storage, "getItem">;
}

export interface PendingCreateReturn {
  action: LogCreateActionId;
  targetPath: string;
  returnTo: string;
  fallback: boolean;
  openedHref: string;
  scope: LogCreateScope;
  token: string | null;
}

function readLogCreateScopeFromStorage(storage: Pick<Storage, "getItem"> | undefined): LogCreateScope | null {
  if (!storage) return null;
  const raw = storage.getItem("elogbook-user");
  if (!raw) return null;
  try {
    const user = JSON.parse(raw) as Record<string, unknown>;
    if (typeof user.id !== "number" || typeof user.role !== "string") return null;
    return {
      userId: user.id,
      studentProfileId: typeof user.studentProfileId === "number" ? user.studentProfileId : null,
      role: user.role,
      departmentId: typeof user.departmentId === "number" ? user.departmentId : null,
      demoMode: Boolean(user.isDemoMode),
    };
  } catch {
    return null;
  }
}

function resolveWindowScope(win: Pick<ReturnWindowLike, "sessionStorage"> | undefined): LogCreateScope | null {
  if (win?.sessionStorage) return readLogCreateScopeFromStorage(win.sessionStorage);
  return getCurrentLogCreateScope();
}

function readValidatedCreateReturnEntry(
  action: LogCreateActionId,
  targetPath: string,
  win: Pick<ReturnWindowLike, "location" | "history" | "sessionStorage"> | undefined,
): { entry: Record<string, unknown>; returnTo: string; scope: LogCreateScope } | null {
  if (!win || !isValidLogCreateAction(action)) return null;
  if (win.location.pathname !== targetPath) return null;
  const state = win.history.state;
  if (!state || typeof state !== "object") return null;
  const raw = (state as Record<string, unknown>)[CREATE_RETURN_STATE_KEY];
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  if (entry.action !== action) return null;
  if (entry.targetPath !== targetPath) return null;
  if (!isValidLogCreateScope(entry.scope) || entry.scope.role !== "student") return null;
  if (!scopesMatch(entry.scope, resolveWindowScope(win))) return null;
  const returnTo = normalizeCreateReturnPath(entry.returnTo, targetPath);
  if (!returnTo) return null;
  return { entry, returnTo, scope: entry.scope };
}

function currentHref(win: Pick<ReturnWindowLike, "location">): string {
  return `${win.location.pathname}${win.location.search}${win.location.hash}`;
}

export function readPendingCreateReturn(
  action: LogCreateActionId,
  targetPath: string,
  win: Pick<ReturnWindowLike, "location" | "history" | "sessionStorage"> | undefined = typeof window !== "undefined" ? window : undefined,
): PendingCreateReturn | null {
  const validated = readValidatedCreateReturnEntry(action, targetPath, win);
  if (!validated || !win) return null;
  const { entry, returnTo, scope } = validated;
  return {
    action,
    targetPath,
    returnTo,
    fallback: entry.fallback === true,
    openedHref: currentHref(win),
    scope,
    token: typeof entry.token === "string" && entry.token.length > 0 ? entry.token : null,
  };
}

export function canExecuteCreateReturn(
  pending: PendingCreateReturn,
  win: Pick<ReturnWindowLike, "location" | "history" | "sessionStorage"> | undefined = typeof window !== "undefined" ? window : undefined,
): boolean {
  if (!win) return false;
  if (currentHref(win) !== pending.openedHref) return false;
  const validated = readValidatedCreateReturnEntry(pending.action, pending.targetPath, win);
  if (!validated) return false;
  const { entry, returnTo, scope } = validated;
  if (pending.token !== null && entry.token !== pending.token) return false;
  if ((entry.fallback === true) !== pending.fallback) return false;
  if (!scopesMatch(pending.scope, scope)) return false;
  return returnTo === pending.returnTo;
}

export function executePendingCreateReturn(
  pending: PendingCreateReturn,
  win: ReturnWindowLike | undefined = typeof window !== "undefined" ? window : undefined,
): "back" | "replace" | "skipped" {
  if (!win || !canExecuteCreateReturn(pending, win)) return "skipped";
  const state = win.history.state as Record<string, unknown>;
  const stored = state[CREATE_RETURN_STATE_KEY] as { returnTo?: unknown; fallback?: unknown };
  const rawReturn = stored.returnTo;
  if (
    stored.fallback !== true &&
    typeof rawReturn === "string" &&
    !isLegacyLogListPath(new URL(rawReturn, "http://return.invalid").pathname)
  ) {
    win.history.back();
    return "back";
  }
  win.history.replaceState(null, "", pending.returnTo);
  win.dispatchEvent(typeof PopStateEvent === "function" ? new PopStateEvent("popstate") : new Event("popstate"));
  return "replace";
}

export function scheduleCreateReturn(
  pending: PendingCreateReturn,
  win: ReturnWindowLike | undefined = typeof window !== "undefined" ? window : undefined,
): (() => void) | null {
  if (!win || !canExecuteCreateReturn(pending, win)) return null;
  let cancelled = false;
  const timer = setTimeout(() => {
    if (cancelled) return;
    executePendingCreateReturn(pending, win);
  }, 0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

export function useLogCreateIntent(
  allowedActions: readonly LogCreateActionId[],
  onCreate: (action: LogCreateActionId) => void,
  options: UseLogCreateIntentOptions,
) {
  const ready = options.ready ?? true;
  const eligible = options.eligible ?? true;
  const targetPath = options.targetPath;
  const onCreateRef = React.useRef(onCreate);
  onCreateRef.current = onCreate;
  const isActionEligibleRef = React.useRef(options.isActionEligible);
  isActionEligibleRef.current = options.isActionEligible;
  const allowedKey = allowedActions.join(",");
  const open = options.open;
  const pendingReturnRef = React.useRef<PendingCreateReturn | null>(null);
  const prevOpenRef = React.useRef<boolean>(Boolean(open));
  const cancelReturnRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = Boolean(open);
    if (open) {
      cancelReturnRef.current?.();
      cancelReturnRef.current = null;
      return;
    }
    if (open === undefined || !wasOpen) return;
    const pending = pendingReturnRef.current;
    if (!pending) return;
    pendingReturnRef.current = null;
    const cancel = scheduleCreateReturn(pending);
    cancelReturnRef.current = cancel;
    return () => {
      cancel?.();
      if (cancelReturnRef.current === cancel) {
        cancelReturnRef.current = null;
      }
    };
  }, [open, targetPath]);

  React.useEffect(() => () => {
    pendingReturnRef.current = null;
    cancelReturnRef.current?.();
    cancelReturnRef.current = null;
  }, []);

  React.useEffect(() => {
    if (!ready) return;
    const actions = (allowedKey ? allowedKey.split(",") : []) as LogCreateActionId[];

    const handleAction = (action: LogCreateActionId) => {
      cancelReturnRef.current?.();
      cancelReturnRef.current = null;
      const actionEligible = eligible && (isActionEligibleRef.current ? isActionEligibleRef.current(action) : true);
      pendingReturnRef.current = null;
      if (!actionEligible) return;
      // Read before onCreate: the history entry still carries the return path the (+) menu stored.
      pendingReturnRef.current = readPendingCreateReturn(action, targetPath);
      onCreateRef.current(action);
    };

    const checkUrl = () => {
      const consumed = consumeLogCreateIntent(actions, targetPath);
      if (consumed) {
        handleAction(consumed);
      }
    };

    checkUrl();

    const handleCustomIntent = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: LogCreateActionId; href?: string; targetPath?: string; scope?: LogCreateScope | null }>).detail;
      if (!detail?.action || !actions.includes(detail.action)) return;
      const eventPath = detail.targetPath ?? detail.href?.split(/[?#]/, 1)[0];
      if (eventPath !== targetPath || window.location.pathname !== targetPath) return;
      if (detail.scope && !scopesMatch(detail.scope, getCurrentLogCreateScope())) {
        consumeLogCreateIntent(actions, targetPath);
        return;
      }
      const consumed = consumeLogCreateIntent(actions, targetPath);
      if (!consumed) return;
      handleAction(consumed);
    };

    window.addEventListener("popstate", checkUrl);
    window.addEventListener(LOG_CREATE_INTENT_EVENT, handleCustomIntent);
    return () => {
      window.removeEventListener("popstate", checkUrl);
      window.removeEventListener(LOG_CREATE_INTENT_EVENT, handleCustomIntent);
    };
  }, [allowedKey, eligible, ready, targetPath]);
}

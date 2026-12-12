const TOKEN_KEY = 'elogbook-token';
const DRAFT_KEY_STORAGE_KEY = 'elogbook-draft-key';
export const SESSION_EXPIRED_EVENT = 'elogbook:session-expired';
export const SESSION_USER_CHANGED_EVENT = 'elogbook:user-changed';
export const SUBSCRIPTION_EXPIRED_EVENT = 'elogbook:subscription-expired';
export const SESSION_CLEARED_EVENT = 'elogbook:session-cleared';

export type TestRole = "student" | "professor" | "hod";
export interface UserSession {
  id: number;
  name: string;
  role: string;
  departmentId: number | null;
  departmentName: string | null;
  collegeId?: number | null;
  collegeName?: string | null;
  studentProfileId: number | null;
  accessExpiresAt?: string | null;
  impersonated?: boolean;
  testRoles?: TestRole[];
  isDemoMode?: boolean;
}

export function isDemoMode(): boolean {
  return Boolean(getCurrentUser()?.isDemoMode);
}

export function getCurrentUser(): UserSession | null {
  const data = window.sessionStorage.getItem('elogbook-user');
  if (!data) return null;
  try {
    return JSON.parse(data) as UserSession;
  } catch {
    return null;
  }
}

export function saveCurrentUser(session: Omit<UserSession, 'isDemoMode'> & Partial<Pick<UserSession, 'isDemoMode'>>): void {
  const previous = getCurrentUser();
  const compact: UserSession = {
    id: session.id,
    name: session.name,
    role: session.role,
    departmentId: session.departmentId,
    departmentName: session.departmentName,
    collegeId: session.collegeId !== undefined ? session.collegeId : previous?.collegeId ?? null,
    collegeName: session.collegeName !== undefined ? session.collegeName : previous?.collegeName ?? null,
    studentProfileId: session.studentProfileId,
    accessExpiresAt: session.accessExpiresAt !== undefined ? session.accessExpiresAt : previous?.id === session.id ? previous.accessExpiresAt ?? null : null,
    impersonated: session.impersonated ?? (previous?.id === session.id && previous.impersonated === true),
    testRoles: session.testRoles ?? (previous?.id === session.id ? previous.testRoles : undefined),
    ...(session.isDemoMode ?? previous?.isDemoMode ? { isDemoMode: true } : {}),
  };
  window.sessionStorage.setItem('elogbook-user', JSON.stringify(compact));
  window.dispatchEvent(new CustomEvent(SESSION_USER_CHANGED_EVENT));
}

export function saveToken(token: string): void {
  window.sessionStorage.setItem(TOKEN_KEY, token);
}

export function getToken(): string | null {
  return window.sessionStorage.getItem(TOKEN_KEY);
}

export function clearMaintenanceNoticeSession(): void {
  const keysToRemove: string[] = [];
  for (let i = 0; i < window.sessionStorage.length; i++) {
    const key = window.sessionStorage.key(i);
    if (key?.startsWith("elogbook-maintenance-notice-shown_")) keysToRemove.push(key);
  }
  keysToRemove.forEach((key) => window.sessionStorage.removeItem(key));
}

export function getTokenTimes(token: string | null = getToken()): { iat: number; exp: number } | null {
  if (!token) return null;
  try {
    const payload = token.split('.')[1];
    const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return Number.isFinite(decoded.iat) && Number.isFinite(decoded.exp) ? { iat: decoded.iat, exp: decoded.exp } : null;
  } catch {
    return null;
  }
}

export function saveDraftKey(key: string): void {
  window.sessionStorage.setItem(DRAFT_KEY_STORAGE_KEY, key);
}

export function getDraftKey(): string | null {
  return window.sessionStorage.getItem(DRAFT_KEY_STORAGE_KEY);
}

export function clearSession(): void {
  window.sessionStorage.removeItem('elogbook-user');
  window.sessionStorage.removeItem('elogbook-authenticated');
  window.sessionStorage.removeItem(TOKEN_KEY);
  window.sessionStorage.removeItem(DRAFT_KEY_STORAGE_KEY);
  window.sessionStorage.removeItem('elogbook-login-summary-pending');
  clearMaintenanceNoticeSession();
  
  const keysToRemove: string[] = [];
  for (let i = 0; i < window.sessionStorage.length; i++) {
    const key = window.sessionStorage.key(i);
    if (key && (key.startsWith('seen_assessments_') || key.startsWith('dismissed_rejected_') || key.startsWith('elogbook-demo-'))) {
      keysToRemove.push(key);
    }
  }
  keysToRemove.forEach(k => window.sessionStorage.removeItem(k));
  window.dispatchEvent(new CustomEvent(SESSION_CLEARED_EVENT));
}

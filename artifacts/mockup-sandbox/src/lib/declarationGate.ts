export async function shouldShowDeclaration(opts: {
  userId: string | number;
  isDemo: boolean;
  storage: Pick<Storage, "getItem" | "setItem">;
  getProfile: () => Promise<{ student?: { declarationAcceptedAt?: string | null } | null }>;
}): Promise<boolean> {
  const { userId, isDemo, storage, getProfile } = opts;
  const key = `disclaimer_accepted_${userId}`;
  if (storage.getItem(key) !== null) return false;
  if (isDemo) return true;

  try {
    const profile = await getProfile();
    if (!profile.student?.declarationAcceptedAt) return true;
    storage.setItem(key, "true");
    return false;
  } catch {
    return true;
  }
}

export function startDeclarationCheck(opts: {
  userId: string | number;
  isDemo: boolean;
  storage: Pick<Storage, "getItem" | "setItem">;
  getProfile: () => Promise<{ student?: { declarationAcceptedAt?: string | null } | null }>;
  timeoutMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onChecking(): void;
  onShow(): void;
  onClear(): void;
}): () => void {
  const {
    userId, isDemo, storage, getProfile, timeoutMs = 5000,
    setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimer = (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
    onChecking, onShow, onClear,
  } = opts;
  const key = `disclaimer_accepted_${userId}`;

  if (storage.getItem(key) !== null) {
    onClear();
    return () => {};
  }
  if (isDemo) {
    onShow();
    return () => {};
  }

  let cancelled = false;
  let timedOut = false;
  let timer: unknown;
  onChecking();
  timer = setTimer(() => {
    if (cancelled) return;
    timedOut = true;
    onShow();
  }, timeoutMs);

  void shouldShowDeclaration({ userId, isDemo, storage, getProfile }).then((shouldShow) => {
    if (cancelled) return;
    clearTimer(timer);
    if (shouldShow) onShow();
    else if (!timedOut) onClear();
  });

  return () => {
    cancelled = true;
    clearTimer(timer);
  };
}

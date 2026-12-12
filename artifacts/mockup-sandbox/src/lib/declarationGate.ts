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

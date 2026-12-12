import { useState } from "react";
import { apiPost } from "@/lib/apiClient";
import { clearSession, getToken, saveCurrentUser, saveToken, type TestRole, type UserSession } from "@/lib/session";

const labels = { student: "Student", professor: "Faculty", hod: "HOD" } as const;
const roles = Object.keys(labels) as TestRole[];

export function TestRoleSwitcher({ user }: { user: UserSession }) {
  const [pending, setPending] = useState<TestRole | null>(null);
  const [error, setError] = useState("");
  const unavailable = roles.filter(role => !user.testRoles?.includes(role));

  async function switchRole(role: TestRole) {
    const previousToken = getToken();
    if (!previousToken || pending || role === user.role) return;
    setPending(role);
    setError("");
    try {
      const next = await apiPost<UserSession & { token: string }>("/api/auth/test-role", { role });
      if (getToken() !== previousToken) return;
      if (!next.token || next.role !== role || !next.testRoles?.includes(role) ||
          next.departmentId !== user.departmentId || next.collegeId !== user.collegeId) {
        throw new Error("Unexpected test account");
      }
      // Start with a fresh page so cached queries, forms and in-flight work stay in the old view.
      clearSession();
      saveToken(next.token);
      saveCurrentUser(next);
      window.sessionStorage.setItem("elogbook-authenticated", "true");
      window.location.replace("/");
    } catch {
      setError("Could not switch roles. Check your connection or ask the admin to check the test accounts.");
    } finally {
      setPending(null);
    }
  }

  return (
    <section aria-label="Test workspace" className="mb-4 rounded-2xl border border-line-soft bg-mist p-2 print:hidden">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="px-2 text-sm font-semibold text-forest" aria-live="polite">
          {pending ? `Opening ${labels[pending]}…` : "Switch test role"}
        </p>
        <div role="group" aria-label="Test role" className="grid grid-cols-3 gap-1">
          {roles.map(role => (
            <button key={role} type="button" aria-pressed={user.role === role}
              disabled={pending !== null || unavailable.includes(role) || user.role === role}
              onClick={() => void switchRole(role)}
              className="min-h-11 rounded-xl bg-card px-2 text-sm font-semibold text-forest shadow-sm disabled:opacity-50 aria-pressed:bg-forest aria-pressed:text-white aria-pressed:opacity-100 sm:px-5">
              {labels[role]}
            </button>
          ))}
        </div>
      </div>
      {unavailable.length > 0 && <p className="p-2 text-sm text-helper">
        Unavailable test roles — {unavailable.map(role => labels[role]).join(", ")}. Ask the admin to check the test accounts.
      </p>}
      {error && <p role="alert" className="p-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}

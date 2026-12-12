import * as React from "react";
import { useLocation } from "wouter";
import { RotateCcw, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clearSession, getCurrentUser, isDemoMode } from "@/lib/session";
import { demoDepartmentOptions, getActiveDemoDepartmentId, setActiveDemoDepartmentId, getActiveDemoProfile,
  getSelectedDemoResident, setSelectedDemoResident, resetDemoWorkspace, DEMO_RESIDENT_CHANGED_EVENT } from "@/lib/demoDepartments";
import {
  DEMO_SOUND_PREFERENCE_CHANGED_EVENT,
  isDemoSoundMuted,
  playDemoSound,
  setDemoSoundMuted,
} from "@/lib/demoSounds";
import {
  DemoRole,
  DEMO_SESSION_CHANGED_EVENT,
  startDemoSession,
  demoPortalHome,
} from "@/lib/demoSession";

export const DEMO_TOUR_SEEN_STORAGE_PREFIX = "arogya-demo-tour-seen-";

const getCurrentDemoRole = (): DemoRole => {
  const userRole = getCurrentUser()?.role;
  if (userRole === "professor") return "faculty";
  if (userRole === "hod") return "hod";
  return "student";
};

export function DemoBanner() {
  const [, setLocation] = useLocation();
  const [soundMuted, setSoundMuted] = React.useState(isDemoSoundMuted);
  const [role, setRole] = React.useState<DemoRole>(getCurrentDemoRole);
  const [, refreshResident] = React.useReducer((value) => value + 1, 0);

  React.useEffect(() => {
    const refreshSoundPreference = () => setSoundMuted(isDemoSoundMuted());
    const handleRoleChange = () => setRole(getCurrentDemoRole());

    window.addEventListener(DEMO_SESSION_CHANGED_EVENT, handleRoleChange);
    window.addEventListener(DEMO_RESIDENT_CHANGED_EVENT, refreshResident);
    window.addEventListener(DEMO_SOUND_PREFERENCE_CHANGED_EVENT, refreshSoundPreference);
    window.addEventListener("storage", refreshSoundPreference);
    return () => {
      window.removeEventListener(DEMO_SESSION_CHANGED_EVENT, handleRoleChange);
      window.removeEventListener(DEMO_RESIDENT_CHANGED_EVENT, refreshResident);
      window.removeEventListener(DEMO_SOUND_PREFERENCE_CHANGED_EVENT, refreshSoundPreference);
      window.removeEventListener("storage", refreshSoundPreference);
    };
  }, []);

  if (!isDemoMode()) return null;

  const resetDemo = () => {
    playDemoSound("click");
    resetDemoWorkspace();
    try {
      for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
        const key = window.localStorage.key(index);
        if (key?.startsWith(DEMO_TOUR_SEEN_STORAGE_PREFIX)) {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // Reloading still restores the in-memory sample data when storage is unavailable.
    }

    window.location.reload();
  };

  const changeDepartment = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const departmentId = Number(event.target.value);
    if (!Number.isInteger(departmentId) || !setActiveDemoDepartmentId(departmentId)) return;
    playDemoSound("click");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => window.location.reload(), reducedMotion ? 0 : 190);
  };

  const changeRole = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const newRole = event.target.value as DemoRole;
    playDemoSound("click");
    startDemoSession(newRole, { skipLoginSummary: true });
    setLocation(demoPortalHome(newRole));
  };

  return (
    <aside
      data-demo-chrome
      aria-label="Demo environment"
      className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 transition-colors duration-200 sm:justify-between"
      style={{
        borderColor: "var(--gothos-line-soft)",
        backgroundColor: "var(--gothos-mist)",
        color: "var(--demo-accent)",
      }}
    >
      <p className="w-full min-w-0 text-xs font-medium leading-5 sm:w-auto sm:flex-1">
        Demo — fictional residents. Starts from Kannur settings; changes clear when you exit.
      </p>

      <label className="flex min-h-11 items-center gap-2 text-xs font-semibold">
        <span className="sr-only">Demo role</span>
        <select
          data-demo-role-selector
          aria-label="Demo role"
          value={role}
          onChange={changeRole}
          className="h-11 max-w-full rounded-lg border border-input bg-white px-2.5 md:text-xs font-semibold text-ink shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 sm:max-w-[13rem]"
          style={{ "--tw-ring-color": "var(--demo-accent)" } as React.CSSProperties}
        >
          <option value="student">Resident</option>
          <option value="faculty">Faculty</option>
          <option value="hod">HOD</option>
        </select>
      </label>

      {role === "student" && <label className="flex min-h-11 min-w-0 items-center gap-2 text-xs font-semibold">
        <span className="sr-only">Demo resident</span>
        <select aria-label="Demo resident" value={getSelectedDemoResident().student.id}
          onChange={(event) => { setSelectedDemoResident(Number(event.target.value)); setLocation("/"); }}
          className="h-11 max-w-full rounded-lg border border-input bg-white px-2.5 md:text-xs font-semibold text-ink">
          {getActiveDemoProfile().residents.map(({ student }) => <option key={student.id} value={student.id}>{student.fullName}</option>)}
        </select>
      </label>}

      <label className="flex min-h-11 min-w-0 items-center gap-2 text-xs font-semibold">
        <span className="sr-only">Demo department</span>
        <select
          aria-label="Demo department"
          value={String(getActiveDemoDepartmentId())}
          onChange={changeDepartment}
          className="h-11 max-w-full rounded-lg border border-input bg-white px-2.5 md:text-xs font-semibold text-ink shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 sm:max-w-[13rem]"
          style={{ "--tw-ring-color": "var(--demo-accent)" } as React.CSSProperties}
        >
          {demoDepartmentOptions.map((option) => (
            <option key={option.id ?? "general-medicine"} value={option.id ?? "general-medicine"} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={resetDemo}
        className="h-11 shrink-0 gap-1.5 border-card-edge bg-card px-2.5 text-xs transition-colors hover:bg-white"
        style={{ color: "var(--demo-accent)" }}
      >
        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
        Reset demo
      </Button>

      <Button type="button" variant="outline" size="sm" className="h-11 text-xs"
        onClick={() => { clearSession(); window.location.assign("/"); }}>
        Exit demo
      </Button>

      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={soundMuted ? "Unmute demo sounds" : "Mute demo sounds"}
        title={soundMuted ? "Unmute demo sounds" : "Mute demo sounds"}
        onClick={() => {
          setDemoSoundMuted(!soundMuted);
          setSoundMuted(!soundMuted);
          if (soundMuted) playDemoSound("click");
        }}
        className="h-11 shrink-0 gap-1.5 border-card-edge bg-card px-2.5 text-xs transition-colors hover:bg-white"
        style={{ color: "var(--demo-accent)" }}
      >
        {soundMuted ? <VolumeX aria-hidden="true" className="h-3.5 w-3.5" /> : <Volume2 aria-hidden="true" className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">{soundMuted ? "Sound off" : "Sound on"}</span>
      </Button>
    </aside>
  );
}

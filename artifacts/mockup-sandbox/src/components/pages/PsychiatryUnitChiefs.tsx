import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { PSYCHIATRY_UNITS } from "@workspace/api-zod";
import { ApiError, apiGet, apiPatch } from "@/lib/apiClient";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type UnitChief = { unit: string; userId: number; name: string };
type FacultyMember = { id: number; name: string; role: string };
type SaveError = { unit: string; userId: number; message: string };

const endpoint = "/api/psychiatry";
const box = "fp-card fp-psychiatry-unit-chiefs rounded-2xl border border-line-soft bg-white p-5 shadow-[0_12px_32px_color-mix(in_srgb,var(--gothos-forest)_5%,transparent)]";
const selectStyle = "h-10 w-full rounded-xl border border-line-soft bg-white px-3 text-base text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-ring/20 sm:text-sm";

export function UnitChiefsPanel() {
  const [data, setData] = useState<{ chiefs: UnitChief[]; faculty: FacultyMember[] } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [savingUnit, setSavingUnit] = useState<string | null>(null);
  const [savedUnit, setSavedUnit] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoadError("");
    setData(null);
    try {
      const [chiefs, faculty] = await Promise.all([
        apiGet<UnitChief[]>(`${endpoint}/unit-chiefs`, { signal: controller.signal }),
        apiGet<FacultyMember[]>(`${endpoint}/faculty`, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      setData({ chiefs, faculty });
      setDrafts(Object.fromEntries(chiefs.map((row) => [row.unit, String(row.userId)])));
    } catch {
      if (!controller.signal.aborted) {
        setData(null);
        setLoadError("Unable to load unit chiefs.");
      }
    }
  }, []);

  useEffect(() => {
    void load();
    return () => controllerRef.current?.abort();
  }, [load]);

  async function saveChief(unit: string, userId: number) {
    if (savingUnit !== null || !Number.isSafeInteger(userId) || userId <= 0) return;
    setSavingUnit(unit);
    setSaveError(null);
    setSavedUnit(null);
    try {
      const saved = await apiPatch<UnitChief>(`${endpoint}/unit-chiefs`, { unit, userId });
      setData((current) => {
        if (!current) return current;
        const others = current.chiefs.filter((row) => row.unit !== saved.unit);
        return { ...current, chiefs: [...others, saved] };
      });
      setDrafts((current) => ({ ...current, [saved.unit]: String(saved.userId) }));
      setSavedUnit(saved.unit);
    } catch (failure) {
      setSaveError({
        unit,
        userId,
        message: failure instanceof ApiError ? failure.message : "Unable to save unit chief.",
      });
    } finally {
      setSavingUnit(null);
    }
  }

  if (loadError) {
    return (
      <section aria-labelledby="unit-chiefs-heading" className={box}>
        <h2 id="unit-chiefs-heading" className="font-display text-lg font-semibold text-ink">Unit chiefs</h2>
        <p role="alert" className="mt-2 text-sm text-terracotta">{loadError}</p>
        <Button type="button" variant="outline" className="mt-3" onClick={() => void load()}>
          Retry
        </Button>
      </section>
    );
  }

  if (!data) {
    return (
      <section aria-labelledby="unit-chiefs-heading" className={box}>
        <h2 id="unit-chiefs-heading" className="font-display text-lg font-semibold text-ink">Unit chiefs</h2>
        <p role="status" className="mt-2 text-sm text-helper">Loading unit chiefs…</p>
      </section>
    );
  }

  const allAssigned = PSYCHIATRY_UNITS.every((unit) => data.chiefs.some((row) => row.unit === unit));
  const showEditor = !allAssigned || editing;

  return (
    <section aria-labelledby="unit-chiefs-heading" className={`${box} space-y-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="unit-chiefs-heading" className="font-display text-lg font-semibold text-ink">Unit chiefs</h2>
          <p className="text-sm text-helper">Entries with a unit are verified by that unit&apos;s chief.</p>
        </div>
        {allAssigned && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={showEditor}
            onClick={() => setEditing((current) => !current)}
            className="border-line-soft text-forest hover:bg-mist"
          >
            <span>{showEditor ? "Hide editor" : "Change unit chiefs"}</span>
            <ChevronDown className={cn("size-4 transition-transform duration-200", showEditor ? "rotate-180" : "rotate-0")} aria-hidden="true" />
          </Button>
        )}
      </div>

      <div className="fp-hod-section-list grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PSYCHIATRY_UNITS.map((unit) => {
          const currentChief = data.chiefs.find((row) => row.unit === unit);
          return (
            <div key={unit} className="fp-card fp-hod-section fp-psychiatry-unit-summary flex items-center justify-between gap-3 rounded-xl border border-line-soft bg-mist/40 px-4 py-2.5">
              <span className="text-xs font-bold uppercase tracking-[0.1em] text-helper">{unit}</span>
              <span className={cn("text-sm font-semibold", currentChief ? "text-ink" : "text-terracotta")}>
                {currentChief ? currentChief.name : "Not assigned"}
              </span>
            </div>
          );
        })}
      </div>

      {showEditor && (
        <>
          {saveError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-terracotta-border bg-terracotta-soft p-3 text-sm text-terracotta">
              <span>{saveError.message}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingUnit !== null}
                onClick={() => void saveChief(saveError.unit, saveError.userId)}
              >
                Retry
              </Button>
            </div>
          )}
          {data.faculty.length === 0 ? (
            <p className="text-sm text-helper">No approved faculty members are available in this department.</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 border-t border-line-soft pt-4 sm:grid-cols-2">
              {PSYCHIATRY_UNITS.map((unit) => {
                const currentChief = data.chiefs.find((row) => row.unit === unit);
                const selectedId = drafts[unit] ?? "";
                const unchanged = !selectedId || Number(selectedId) === currentChief?.userId;
                const savingThisUnit = savingUnit === unit;
                return (
                  <div key={unit} className="fp-card fp-hod-person-card min-w-0 space-y-2.5 rounded-xl border border-line-soft bg-mist/30 p-4">
                    <label className="block space-y-1.5 text-sm font-medium text-ink">
                      <span>{unit}</span>
                      <select
                        aria-label={`${unit} chief`}
                        className={selectStyle}
                        value={selectedId}
                        disabled={savingUnit !== null}
                        onChange={(event) => {
                          const next = event.target.value;
                          setDrafts((current) => ({ ...current, [unit]: next }));
                          if (saveError?.unit === unit) setSaveError(null);
                          if (savedUnit === unit) setSavedUnit(null);
                        }}
                      >
                        <option value="">Select unit chief</option>
                        {data.faculty.map((member) => (
                          <option key={member.id} value={String(member.id)}>
                            {member.name} ({member.role === "hod" ? "HOD" : "Faculty"})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-helper">
                        {currentChief ? `Current chief: ${currentChief.name}` : "No unit chief set"}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-10 bg-forest text-white hover:bg-deep"
                        disabled={savingUnit !== null || unchanged}
                        onClick={() => void saveChief(unit, Number(selectedId))}
                      >
                        {savingThisUnit ? "Saving…" : "Save"}
                      </Button>
                    </div>
                    {savedUnit === unit && (
                      <p role="status" className="text-xs font-semibold text-emerald-text">
                        {unit} chief saved.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

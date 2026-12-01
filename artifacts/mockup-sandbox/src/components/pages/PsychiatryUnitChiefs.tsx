import { useCallback, useEffect, useRef, useState } from "react";
import { PSYCHIATRY_UNITS } from "@workspace/api-zod";
import { ApiError, apiGet, apiPatch } from "@/lib/apiClient";
import { Button } from "@/components/ui/button";

type UnitChief = { unit: string; userId: number; name: string };
type FacultyMember = { id: number; name: string; role: string };
type SaveError = { unit: string; userId: number; message: string };

const endpoint = "/api/psychiatry";
const box = "rounded-2xl border border-[#d3e7e2] bg-white p-5 shadow-sm";
const selectStyle = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base sm:text-sm";

export function UnitChiefsPanel() {
  const [data, setData] = useState<{ chiefs: UnitChief[]; faculty: FacultyMember[] } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [savingUnit, setSavingUnit] = useState<string | null>(null);
  const [savedUnit, setSavedUnit] = useState<string | null>(null);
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
        <h2 id="unit-chiefs-heading" className="text-lg font-semibold text-slate-900">Unit chiefs</h2>
        <p role="alert" className="mt-2 text-sm text-rose-800">{loadError}</p>
        <Button type="button" variant="outline" className="mt-3" onClick={() => void load()}>
          Retry
        </Button>
      </section>
    );
  }

  if (!data) {
    return (
      <section aria-labelledby="unit-chiefs-heading" className={box}>
        <h2 id="unit-chiefs-heading" className="text-lg font-semibold text-slate-900">Unit chiefs</h2>
        <p role="status" className="mt-2 text-sm text-slate-600">Loading unit chiefs…</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="unit-chiefs-heading" className={`${box} space-y-4`}>
      <div>
        <h2 id="unit-chiefs-heading" className="text-lg font-semibold text-slate-900">Unit chiefs</h2>
        <p className="text-sm text-slate-600">Entries with a unit are verified by that unit&apos;s chief.</p>
      </div>
      {saveError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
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
        <p className="text-sm text-slate-600">No approved faculty members are available in this department.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {PSYCHIATRY_UNITS.map((unit) => {
            const currentChief = data.chiefs.find((row) => row.unit === unit);
            const selectedId = drafts[unit] ?? "";
            const unchanged = !selectedId || Number(selectedId) === currentChief?.userId;
            const savingThisUnit = savingUnit === unit;
            return (
              <div key={unit} className="min-w-0 space-y-2 rounded-xl border border-teal-100 bg-teal-50/30 p-4">
                <label className="block space-y-1.5 text-sm font-medium text-slate-900">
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
                  <span className="text-xs text-slate-600">
                    {currentChief ? `Current chief: ${currentChief.name}` : "No unit chief set"}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-10 bg-teal-700 text-white hover:bg-teal-800"
                    disabled={savingUnit !== null || unchanged}
                    onClick={() => void saveChief(unit, Number(selectedId))}
                  >
                    {savingThisUnit ? "Saving…" : "Save"}
                  </Button>
                </div>
                {savedUnit === unit && (
                  <p role="status" className="text-xs font-medium text-emerald-800">
                    {unit} chief saved.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

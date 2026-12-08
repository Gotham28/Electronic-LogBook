import { useEffect, useId, useMemo, useRef, useState } from "react";
import { findIcd11Chapter06Diagnosis, psychiatryDiagnosisOptions, psychiatryDiagnosisTextLimit, searchIcd11Chapter06Diagnoses, type Icd11Diagnosis } from "@workspace/api-zod";
import { Input } from "@/components/ui/input";

type Group = { name: string; diagnosis?: Icd11Diagnosis; children: Group[] };

function groupResults(matches: Icd11Diagnosis[]): Group {
  const root: Group = { name: "", children: [] };
  for (const match of matches) {
    let group = root;
    for (const name of [...match.parents, `${match.code} ${match.title}`]) {
      const existing = group.children.find((child) => child.name === name);
      if (existing) group = existing;
      else {
        const next: Group = { name, children: [] };
        group.children.push(next);
        group = next;
      }
    }
    group.diagnosis = match;
  }
  return root;
}

function DiagnosisGroup({ group, expanded, onSelect }: { group: Group; expanded: boolean; onSelect: (code: string) => void }) {
  return <ul className="space-y-1">{group.children.map((item) => <DiagnosisBranch key={item.name} item={item} expanded={expanded} onSelect={onSelect} />)}</ul>;
}

function DiagnosisBranch({ item, expanded, onSelect }: { item: Group; expanded: boolean; onSelect: (code: string) => void }) {
  const [open, setOpen] = useState(expanded);
  const diagnosis = item.diagnosis;
  const branch = item.children.length > 0;
  return <li>
    <div className="flex items-start gap-0.5">
      {branch && <button type="button" aria-expanded={open} aria-label={diagnosis ? `${open ? "Collapse" : "Expand"} ${diagnosis.code}` : undefined}
        className="shrink-0 rounded-md px-1.5 py-1 text-left text-sm font-semibold text-forest transition-colors hover:bg-mist" onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span>{!diagnosis && <> {item.name}</>}
      </button>}
      {diagnosis && <button type="button" data-diagnosis-code={diagnosis.code} className="w-full rounded-md px-2 py-1 text-left text-sm text-ink transition-colors hover:bg-mist focus-visible:bg-mist" onClick={() => onSelect(diagnosis.code)}>
        <span className="font-semibold text-forest">{diagnosis.code}</span> {diagnosis.title}
      </button>}
    </div>
    {branch && open && <div className="my-1 ml-2 border-l border-line-soft pl-2"><DiagnosisGroup group={item} expanded={expanded} onSelect={onSelect} /></div>}
  </li>;
}

export function Chapter06DiagnosisPicker({ code, onSelect }: { code: string; onSelect: (code: string) => void }) {
  const modeId = useId();
  const textId = useId();
  const mode = code.startsWith("text:") ? "text" : code === "other" || code === "evaluation" ? code : "icd11";
  return <div className="space-y-3">
    <label htmlFor={modeId} className="block text-sm font-medium text-ink">Diagnosis type</label>
    <select id={modeId} className="h-10 w-full rounded-xl border border-line-soft bg-white px-3 text-base text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-ring/20 sm:text-sm" value={mode}
      onChange={(event) => onSelect(event.target.value === "icd11" ? "" : event.target.value === "text" ? "text:" : event.target.value)}>
      <option value="icd11">ICD-11 diagnosis</option>
      <option value="other">{psychiatryDiagnosisOptions.other}</option>
      <option value="evaluation">{psychiatryDiagnosisOptions.evaluation}</option>
      <option value="text">Enter a diagnosis</option>
    </select>
    {mode === "icd11" && <Icd11Search code={code} onSelect={onSelect} />}
    {mode === "text" && <div className="space-y-1.5">
      <label htmlFor={textId} className="text-sm font-medium text-ink">Psychiatric diagnosis</label>
      <Input id={textId} className="rounded-xl border-line-soft bg-white focus-visible:border-forest" value={code.slice(5)} maxLength={psychiatryDiagnosisTextLimit}
        onChange={(event) => onSelect(`text:${event.target.value}`)} />
    </div>}
  </div>;
}

function Icd11Search({ code, onSelect }: { code: string; onSelect: (code: string) => void }) {
  const inputId = useId();
  const resultsId = useId();
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const restoringFocus = useRef(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = findIcd11Chapter06Diagnosis(code);
  const matches = useMemo(() => searchIcd11Chapter06Diagnoses(query), [query]);
  const tree = useMemo(() => open ? groupResults(matches) : null, [matches, open]);

  useEffect(() => {
    if (!open) return;
    // A Safari tap can blur the input before the result receives its click.
    // Use pointerdown (capture) to detect outside taps on all browsers.
    // Do NOT use focusin for dismiss: on Android Chrome focusin fires before
    // pointerdown, closing the list before the click on a result can land.
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
    };
  }, [open]);

  function close(restore: boolean) {
    if (restore && input.current !== document.activeElement) {
      restoringFocus.current = true;
      input.current?.focus();
      restoringFocus.current = false;
    }
    setOpen(false);
  }

  function choose(value: string) {
    onSelect(value);
    close(true);
    setQuery("");
  }

  return <div ref={picker} className="relative space-y-1.5" onKeyDown={(event) => {
    if (event.key === "Escape" && open) { event.preventDefault(); close(true); }
  }}>
    <label htmlFor={inputId} className="text-sm font-medium text-ink">ICD-11 diagnosis</label>
    <Input ref={input} id={inputId} className="rounded-xl border-line-soft bg-white focus-visible:border-forest" autoComplete="off" placeholder="Type code or name"
      aria-controls={open ? resultsId : undefined} aria-describedby={`${inputId}-source`}
      value={open ? query : selected ? `${selected.code} ${selected.title}` : query}
      onFocus={() => { if (!restoringFocus.current) { setQuery(selected?.code ?? query); setOpen(true); } }}
      onClick={() => { if (!open) { setQuery(selected?.code ?? query); setOpen(true); } }}
      onChange={(event) => { onSelect(""); setQuery(event.target.value); setOpen(true); }}
      onKeyDown={(event) => {
        if (open && event.key === "Enter") {
          event.preventDefault();
          const exact = findIcd11Chapter06Diagnosis(query);
          if (exact) choose(exact.code);
          else if (matches.length === 1) choose(matches[0].code);
        }
        if (open && event.key === "ArrowDown") {
          event.preventDefault();
          const results = document.getElementById(resultsId);
          const visible = (selector: string) => [...(results?.querySelectorAll<HTMLElement>(selector) ?? [])].find((element) => element.getClientRects().length > 0);
          (visible("[data-diagnosis-code]") ?? visible("button"))?.focus();
        }
      }} />
    {open && tree && <section id={resultsId} aria-label="ICD-11 Chapter 06 results" className="max-h-72 overflow-auto rounded-xl border border-line-soft bg-white p-2 shadow-lg">
      {matches.length ? <DiagnosisGroup key={query} group={tree} expanded={Boolean(query.trim())} onSelect={choose} /> :
        <p role="status" className="px-2 py-2 text-sm text-helper">No Chapter 06 diagnoses match.</p>}
    </section>}
    <p id={`${inputId}-source`} className="text-xs text-helper">WHO ICD-11 MMS 2026-01 · Chapter 06 · <a className="underline text-forest" href="https://icd.who.int/docs/icd-api/license/" target="_blank" rel="noreferrer">CC BY-ND 3.0 IGO</a></p>
  </div>;
}

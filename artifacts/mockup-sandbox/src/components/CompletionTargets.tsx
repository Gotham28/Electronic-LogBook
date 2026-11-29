import {LogbookReview} from "./LogbookReview";
import * as React from "react";
import { apiGet } from "@/lib/apiClient";
import { isDemoMode } from "@/lib/session";

type Target = {pending:number;rejected:number;roleCounts:Record<string,number>;targetKey:string;group:string;name:string;required:number;logged:number;verified:number;credited:number;remaining:number;unresolved:number;acceptedRoles:string[]};
type Progress = {unmapped?:number;optional?:{group:string;name:string;logged:number}[];enrolled:boolean;configured?:boolean;targets?:Target[];summary?:{targetsMet:number;remainingTotal:number;logged:number;verified:number}};
export function CompletionTargets({studentId,legacy,revision}: {studentId:number;legacy:React.ReactNode;revision?:unknown}) {
  const [state,setState] = React.useState<{id:number; progress?:Progress; error?:boolean}>();
  const [attempt,retry] = React.useReducer(n=>n+1,0);
  React.useEffect(()=>{
    let current = true;
    setState(undefined);
    if (isDemoMode()) { setState({id:studentId,progress:{enrolled:false}}); return; }
    apiGet("/api/completion/policy").then(scope=>{
      if(typeof scope?.enrolled!=="boolean") throw new Error();
      return scope.enrolled ? apiGet("/api/completion/students/"+studentId) : scope;
    }).then(p=>{
      if (typeof p?.enrolled !== "boolean") throw new Error();
      if(current) setState({id:studentId,progress:p});
    }).catch(()=>{if(current) setState({id:studentId,error:true});});
    return ()=>{current=false;};
  },[studentId,revision,attempt]);
  if (!state || state.id!==studentId) return <p>Loading procedure targets…</p>;
  if (state.error || !state.progress) return <p role="alert">Procedure targets could not be loaded. <button onClick={retry}>Retry</button></p>;
  const p = state.progress;
  if (!p.enrolled) return <>{legacy}</>;
  if (!p.configured || !p.summary || !p.targets) return <p>Procedure targets have not been published for this cohort.</p>;
  return <section className="space-y-3"><h3 className="font-semibold">Procedure targets</h3>
    <p>{p.summary.targetsMet} of {p.targets.length} targets met · {p.summary.remainingTotal} remaining · {p.summary.logged} logged · {p.summary.verified} verified</p>
    {p.targets.map(t=><details className="rounded-xl border p-3" key={t.targetKey}><summary>{t.group} · {t.name} — {t.credited}/{t.required} credited · {t.remaining} remaining</summary>
      <p>{t.logged} logged · {t.verified} verified · {t.unresolved} awaiting role confirmation</p>
      <p>{t.pending} pending · {t.rejected} rejected</p><p>Confirmed roles: {Object.entries(t.roleCounts).map(([role,n])=>role+" ("+n+")").join(", ")||"None"}</p>
      <p>Roles earning credit: {t.acceptedRoles.join(", ")}</p></details>)}{p.optional?.length ? <details><summary>Optional experience</summary>{p.optional.map(o=><p key={o.group+o.name}>{o.group} · {o.name}: {o.logged} logged</p>)}</details>:null}
    {!!p.unmapped&&<p>{p.unmapped} entries could not be matched to a target.</p>}<LogbookReview studentId={studentId} /></section>;
}


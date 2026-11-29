import * as React from "react";
import {apiGet,apiPost} from "@/lib/apiClient";
type Item={id:number;group:string;name:string;required:number;roles:string[]};
export function CompletionPolicyEditor(){
 const [catalog,setCatalog]=React.useState<{version:number;state:string;items:Item[];roles:string[]}|null>(null);
 const [cohort,setCohort]=React.useState(""),[date,setDate]=React.useState(""),[status,notify]=React.useState(""),[busy,lock]=React.useState(false);
 const modules=["cases","procedures","academics","postings","assessments","conferences","certifications","appraisals","thesis"];
 const [enable,setEnable]=React.useState(false),[startMonth,start]=React.useState(""),[endMonth,end]=React.useState("");
 const [coverage,cover]=React.useState<string[]>([]),[mandatory,requireSections]=React.useState<string[]>([]);
 const [empty,emptyRule]=React.useState(""),[confirmed,confirm]=React.useState(false),[allowCorrection,allow]=React.useState(false);
 const [exceptions,exempt]=React.useState("");
 const [retry,reload]=React.useReducer(n=>n+1,0);
 React.useEffect(()=>{let current=true;apiGet("/api/completion/policy").then(async p=>{
 if(!p.enrolled)return; const c=await apiGet("/api/completion/catalogue");
 if(!current)return;
 setCatalog(c);
 setCohort(c.saved?.cohort??"");setDate(c.saved?.effectiveFrom??"");
 const schedule=c.saved?.schedule;
 setEnable(Boolean(schedule?.startMonth));start(schedule?.startMonth??"");end(schedule?.endMonth??"");
 cover(schedule?.coverage??[]);requireSections(schedule?.mandatoryEvidence??[]);emptyRule(schedule?.emptyMonths??"");
 exempt((schedule?.exemptMonths??[]).join(", "));allow(schedule?.allowRoleCorrection===true);confirm(false);}).catch(()=>{if(current)notify("Could not load policy settings.");});
 return ()=>{current=false;};},[retry]);
 function edit(id:number,patch:Partial<Item>){setCatalog(c=>c&&({...c,items:c.items.map(i=>i.id===id?{...i,...patch}:i)}));}
 async function save(){if(!catalog||busy)return;lock(true);try{await apiPost("/api/completion/policy",{expectedVersion:catalog.version,resume:catalog.state==="suspended",cohort,effectiveFrom:date,...(enable?{schedule:{startMonth,endMonth,coverage,mandatoryEvidence:mandatory,
 timezone:"Asia/Kolkata",monthlySigner:"assigned_mentor",finalSigner:"department_hod",emptyMonths:empty,allowRoleCorrection:allow,
 exemptMonths:exceptions.split(",").map(v=>v.trim()).filter(Boolean)}}:{}),targets:catalog.items.map(({id,required,roles})=>({id,required,roles}))});
 notify("Published for "+cohort);reload();}catch(e){notify(e instanceof Error?e.message:"Could not publish");}finally{lock(false);}}
 async function suspend(){
   if(!catalog || busy || !window.confirm("Pause monthly decisions and final certification for this department?"))return;
   lock(true);
   try {await apiPost("/api/completion/policy/"+catalog.version+"/suspend",{});notify("Reviews suspended.");reload();}
   catch(e){notify(e instanceof Error?e.message:"Could not suspend reviews");}finally{lock(false);}
 }
 if(!catalog)return status?<p role="alert">{status} <button onClick={reload}>Retry</button></p>:null;
 return <form className="space-y-3 rounded-xl border p-4" onSubmit={e=>{e.preventDefault();void save();}}>
 <h3>Procedure credit policy · version {catalog.version}</h3><p>Policy status: {catalog.state}</p>{catalog.state!=="suspended" && <button type="button" disabled={busy} onClick={suspend}>Pause department reviews</button>}<label>Cohort <input required value={cohort} onChange={e=>setCohort(e.target.value)}/></label>
 <label> Effective from <input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
 {catalog.items.map(i=><fieldset key={i.id}><legend>{i.group} · {i.name}</legend><label>Required <input type="number" min="0" value={i.required} onChange={e=>edit(i.id,{required:Number(e.target.value)})}/></label>
 {i.required===0?" Exposure only":catalog.roles.map(r=><label key={r} className="ml-3"><input type="checkbox" checked={i.roles.includes(r)} onChange={e=>edit(i.id,{roles:e.target.checked?[...i.roles,r]:i.roles.filter(v=>v!==r)})}/> {r}</label>)}</fieldset>)}
 <label className="block"><input type="checkbox" checked={enable} onChange={e=>setEnable(e.target.checked)}/> Configure monthly and final review</label>
 {enable&&<fieldset className="space-y-2"><legend>Approved cohort review rules</legend>
 <label>First month <input type="month" required value={startMonth} onChange={e=>start(e.target.value)}/></label>
 <label> Last month <input type="month" required value={endMonth} min={startMonth} onChange={e=>end(e.target.value)}/></label>
 <label className="block">Exempt months (YYYY-MM, comma separated) <input value={exceptions} onChange={e=>exempt(e.target.value)}/></label>
 <label>Empty months <select required value={empty} onChange={e=>emptyRule(e.target.value)}><option value="">Select a rule</option><option value="allow_review">Guide may review an empty month</option><option value="require_entries">Entries are required</option></select></label>
 {modules.map(m=><div key={m}><label><input type="checkbox" checked={coverage.includes(m)} onChange={e=>{
 cover(e.target.checked?[...coverage,m]:coverage.filter(x=>x!==m));if(!e.target.checked)requireSections(mandatory.filter(x=>x!==m));}}/> Review {m}</label>
 {coverage.includes(m)&&<label className="ml-3"><input type="checkbox" checked={mandatory.includes(m)} onChange={e=>requireSections(e.target.checked?[...mandatory,m]:mandatory.filter(x=>x!==m))}/> Mandatory final evidence</label>}</div>)}
 <label className="block"><input type="checkbox" checked={allowCorrection} onChange={e=>allow(e.target.checked)}/> Permit role confirmation on eligible historical entries</label>
 <label className="block"><input required type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/> The college approved this scope, the India calendar, the assigned guide as monthly signer and one department HOD signature for completion.</label></fieldset>}
 <button disabled={busy||(enable&&(!confirmed||!coverage.length))}>{catalog.state==="suspended"?"Publish corrected policy and resume this cohort":"Publish cohort targets"}</button><p role="status">{status}</p></form>;
}

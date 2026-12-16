import assert from "node:assert/strict";
import test from "node:test";
import { loadPrintableRecord } from "../src/lib/printable-logbook";

const snapshot = {configured:true,status:"Interim",printToken:"a",preview:"b",gaps:[],months:[],version:1};
function fixtures(scope: boolean[], reviews: unknown[], sections: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = {
    logs: {profile:{course:"fixture"},caseLogs:[],procedureLogs:[],academicLogs:[],clinicalWorkLogs:[],conferenceLogs:[]},
    postings:[],assessments:[],thesis:{data:null},certifications:[],mine:[],...sections,
  };
  return async (path:string) => {
    if(path.endsWith("/policy")) return {enrolled:scope.shift()};
    if(path.includes("/reviews/final?")) return reviews.shift();
    const key=path.split("/").pop()!;
    assert.ok(Object.hasOwn(data,key));
    if(data[key] instanceof Error) throw data[key];
    return data[key];
  };
}
test("an unenrolled resident keeps the interim PDF and a mid-load enrolment requires a retry",async()=>{
  const record = await loadPrintableRecord(4,false,fixtures([false,false],[]));
  assert.equal(record.pilot,false);
  assert.equal(record.review.status,"Interim - no published completion policy");
  assert.match(record.review.gaps[0],/does not certify completion/);
  await assert.rejects(loadPrintableRecord(4,false,fixtures([false,true],[])));
});
test("interim, suspended, awaiting review and an unconfigured cohort can print their recorded state",async()=>{
  for(const status of ["Interim","Suspended","Awaiting final review","Review coverage not configured"]){
    const review={...snapshot,status,configured:status!=="Review coverage not configured"};
    assert.equal((await loadPrintableRecord(4,false,fixtures([true],[review,review]))).review.status,status);
  }
});
test("approved output requires a current complete signature with zero gaps",async()=>{
  const valid={...snapshot,status:"approved",currentDecision:{outcome:"approved",signerId:5,decidedAt:"2026-01-01T12:00:00Z"}};
  assert.equal((await loadPrintableRecord(4,false,fixtures([true],[valid,valid]))).review.status,"approved");
  for(const review of [{...valid,currentDecision:null},{...valid,gaps:["missing evidence"]},{...valid,configured:false}]){
    await assert.rejects(loadPrintableRecord(4,false,fixtures([true],[review,review])));
  }
});
test("missing, changed, malformed and failed responses prevent printing",async()=>{
  for(const review of [null,{...snapshot,status:"unknown"},{...snapshot,printToken:"changed"},{...snapshot,preview:"changed"}]){
    await assert.rejects(loadPrintableRecord(4,false,fixtures([true],[snapshot,review])));
  }
  for(const sections of [{mine:{}},{logs:{}},{logs:{profile:{},caseLogs:[],procedureLogs:[],academicLogs:[],clinicalWorkLogs:[]}},{thesis:{}},{certifications:new Error("fixture failure")}]){
    await assert.rejects(loadPrintableRecord(4,false,fixtures([true],[snapshot,snapshot],sections)));
  }
});

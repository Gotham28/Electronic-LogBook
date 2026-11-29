import assert from "node:assert/strict";
import test from "node:test";
import { calculateProcedureCompletion } from "../src/lib/procedure-completion.js";

test("procedure completion counts submitted, verified, qualifying roles, and pending deficits separately", () => {
  const result = calculateProcedureCompletion([
    { targetKey: "gyn-a", group: "Gynaecology", name: "Procedure A", required: 2, acceptedRoles: ["performed"] },
  ], [
    { group: "Gynaecology", name: "Procedure A", status: "verified", deleted: false, reviewerId: 5, confirmedRole: "performed" },
    { group: "Gynaecology", name: "Procedure A", status: "verified", deleted: false, reviewerId: 5, confirmedRole: "observed" },
    { group: "Gynaecology", name: "Procedure A", status: "pending", deleted: false, reviewerId: null, confirmedRole: null },
    { group: "Gynaecology", name: "Procedure A", status: "rejected", deleted: false, reviewerId: 5, confirmedRole: null },
    { group: "Gynaecology", name: "Procedure A", status: "verified", deleted: true, reviewerId: 5, confirmedRole: "performed" },
  ]);
  assert.equal(result.configured, true);
  if (!result.configured) return;
  assert.deepEqual(result.summary, { targetsMet: 0, creditedTowardTotal: 1, requiredTotal: 2, remainingTotal: 1, logged: 4, verified: 2 });
  assert.equal(result.targets[0].unresolved, 0);
});

test("missing target rules are unconfigured rather than complete", () => {
  assert.deepEqual(calculateProcedureCompletion([], []), { configured: false, targets: [], summary: null });
});

test("14 entries produce 11 verified, seven credited and three remaining",()=>{
  const rule={targetKey:"a",procedureTypeId:1,group:"Test",name:"A",required:10,acceptedRoles:["performed"]};
  const entry={procedureTypeId:1,group:"Old",name:"Label",status:"verified" as const,deleted:false,reviewerId:5,confirmedRole:"performed"};
  const result=calculateProcedureCompletion([rule],[...Array(7).fill(entry),...Array(3).fill({...entry,confirmedRole:"observed"}),
    ...Array(2).fill({...entry,status:"pending"}),{...entry,status:"rejected"},{...entry,confirmedRole:null}]);
  assert.deepEqual(result.summary,{targetsMet:0,creditedTowardTotal:7,requiredTotal:10,remainingTotal:3,logged:14,verified:11});
  assert.equal(result.targets[0].unresolved,1);
});
test("surplus, optional exposure and ambiguous historical labels never cover another deficit",()=>{
  const rule={targetKey:"a",procedureTypeId:1,group:"Test",name:"A",required:10,acceptedRoles:["performed"]};
  const entry={procedureTypeId:1,group:"Test",name:"A",status:"verified" as const,deleted:false,reviewerId:5,confirmedRole:"performed"};
  const result=calculateProcedureCompletion([rule,{...rule,targetKey:"b",procedureTypeId:2},{...rule,targetKey:"c",procedureTypeId:3,required:0}],
    [...Array(20).fill(entry),{...entry,procedureTypeId:null},{...entry,procedureTypeId:3}]);
  assert.deepEqual(result.summary,{targetsMet:1,creditedTowardTotal:10,requiredTotal:20,remainingTotal:10,logged:22,verified:22});
  assert.equal(result.unmapped,1);
});

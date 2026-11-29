import assert from "node:assert/strict";
import test from "node:test";
import jwt from "jsonwebtoken";
import { accounts, setup, request } from "./support.js";
import { db, usersTable, collegesTable,departmentsTable,procedureTypesTable,procedureLogsTable,studentsTable as students } from "./database.js";
import { eq } from "drizzle-orm";

test("completion access resolves the resident profile and isolates the enrolled department", async () => {
  const {server,base} = await setup();
  try {
    const student = accounts.student0, guide = accounts.faculty0;
    const [college]=await db.insert(collegesTable).values({name:"Fixture College B",code:"fixture-b"}).returning();
    await db.update(departmentsTable).set({collegeId:college.id,name:"Gynecology",code:"GYN"}).where(eq(departmentsTable.id,student.departmentId));
    await db.update(departmentsTable).set({name:"Gynecology",code:"GYN"}).where(eq(departmentsTable.id,accounts.student1.departmentId));
    await db.update(departmentsTable).set({collegeId:college.id,name:"Pediatrics",code:"PED"}).where(eq(departmentsTable.id,accounts.student2.departmentId));
    const path = "/completion/students/"+student.studentId;
    await db.update(students).set({mentorId:guide.id}).where(eq(students.id,student.studentId!));
    const [adminRow]=await db.insert(usersTable).values({fullName:"Fixture admin",email:"pilot-admin@example.test",role:"admin",status:"approved",passwordHash:"unused"}).returning();
    const admin={id:adminRow.id,departmentId:0,role:"admin",email:adminRow.email,token:jwt.sign({id:adminRow.id,sessionVersion:0},process.env.JWT_SECRET!,{expiresIn:"1h"})};
    for(const [actor,dept,expected] of [[undefined,student.departmentId,401],[guide,student.departmentId,403],[admin,999999,404],[admin,student.departmentId,200]] as const){
      const url="/superadmin/departments/"+dept+"/completion-enrolment?collegeId="+college.id;
      const answer=await request(base,url,actor,"POST",{});
      console.info("POST",url,"actor",actor?.id??"anonymous","{}",answer.status,JSON.stringify(answer.body));
      assert.equal(answer.status,expected);
    }
    for (const [actor,url,status,body] of [
      [undefined,path,401,undefined], [accounts.faculty20,path,403,{message:"Outside resident scope"}],
      [guide,path,200,{enrolled:true,configured:false}], [guide,"/completion/students/999999",404,{message:"Resident not found"}],
      [accounts.student2,"/completion/students/"+accounts.student2.studentId,200,{enrolled:false}],
      [accounts.hod1,path,403,{message:"Outside resident scope"}],
      [accounts.student1,"/completion/students/"+accounts.student1.studentId,200,{enrolled:false}]
    ] as const) {
      const result = await request(base,url,actor);
      console.info("GET",url,"actor",actor?.id ?? "anonymous",result.status,JSON.stringify(result.body));
      assert.equal(result.status,status);
      if(body) assert.deepEqual(result.body,body);
    }
    const [type]=await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId,student.departmentId!));
    const schedule={startMonth:"2026-01",endMonth:"2026-01",timezone:"Asia/Kolkata",coverage:["cases","procedures","academics","assessments","conferences","certifications","postings","appraisals","thesis"],mandatoryEvidence:["procedures"],
      allowRoleCorrection:true,emptyMonths:"require_entries",monthlySigner:"assigned_mentor",finalSigner:"department_hod",exemptMonths:[]};
    const firstPolicy={expectedVersion:1,cohort:"2026",effectiveFrom:"2026-01-01",schedule,
      targets:[{id:type.id,required:1,roles:["performed_independently"]}]};
    for(const roles of [[],["not_configured"]]){
      assert.equal((await request(base,"/completion/policy",accounts.hod0,"POST",{...firstPolicy,targets:[{id:type.id,required:1,roles}]})).status,400);
    }
    const writes=await Promise.all([1,2].map(()=>request(base,"/completion/policy",accounts.hod0,"POST",firstPolicy)));
    assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
    const catalogue=await request(base,"/completion/catalogue",accounts.hod0);
    assert.deepEqual(catalogue.body.items[0].roles,firstPolicy.targets[0].roles);
    assert.equal(catalogue.body.saved.cohort,firstPolicy.cohort);
    const [log]=await db.insert(procedureLogsTable).values({studentId:student.studentId!,procedureTypeId:type.id,procedureGroup:type.group,procedureName:type.name,
      supervisorId:guide.id,date:"2026-01-22",patientAge:"30",patientUhid:"fixture",competencyLevel:"observed"}).returning();
    const [historical]=await db.insert(procedureLogsTable).values({studentId:student.studentId!,procedureTypeId:type.id,procedureName:type.name,procedureGroup:type.group,supervisorId:guide.id,date:"2026-01-02",status:"verified",patientUhid:"fixture",patientAge:"30",competencyLevel:"observed"}).returning();
    const roleBody={role:"performed_independently",expectedReviewedAt:null};
    for(const [actor,row,expected] of [[undefined,historical.id,401],[accounts.faculty20,historical.id,403],[guide,999999,404],[guide,historical.id,200],[guide,historical.id,409]] as const){
      const url="/completion/procedures/"+row+"/confirm-role";
      const response=await request(base,url,actor,"POST",roleBody);
      console.info("POST",url,"actor",actor?.id??"anonymous",JSON.stringify(roleBody),response.status,JSON.stringify(response.body));
      assert.equal(response.status,expected);
    }
    const route="/logs/procedure/"+log.id+"/review";
    assert.equal((await request(base,route,guide,"PATCH",{status:"verified"})).status,400);
    assert.equal((await request(base,route,guide,"PATCH",{status:"verified",facultyVerifiedLevel:"performed_independently"})).status,200);
    assert.equal((await request(base,path,student)).body.summary.remainingTotal,0);
    const roster=await request(base,"/admin/roster",accounts.hod0);
    const rosterRow=roster.body.students.find((r:{studentProfileId:number})=>r.studentProfileId===student.studentId);
    assert.equal(rosterRow.verified.procedures,2);
    assert.equal(rosterRow.procedureCredit.creditedTowardTotal,1);
    assert.equal(rosterRow.procedureCredit.remainingTotal,0);
    const controlRoster=await request(base,"/admin/roster",accounts.hod1);
    assert.ok(controlRoster.body.students.every((r:object)=>!("procedureCredit" in r)));
    const month=path+"/reviews/2026-01",final=path+"/reviews/final";
    for(const section of ["2026-01","final"]){
      const suffix="/reviews/"+section;
      for(const [actor,profile,expected] of [[undefined,student.studentId,401],[accounts.faculty20,student.studentId,403],[guide,student.studentId,200],[guide,999999,404]] as const){
        const url="/completion/students/"+profile+suffix;
        const answer=await request(base,url,actor);
        console.info("GET",url,"actor",actor?.id??"anonymous",answer.status,JSON.stringify(answer.body));
        assert.equal(answer.status,expected);
      }
    }
    const read=await request(base,month,guide);assert.equal(read.status,200,JSON.stringify(read.body));
    assert.deepEqual(read.body.gaps,[]);
    const signed={outcome:"reviewed",expectedToken:read.body.preview,requestKey:crypto.randomUUID(),issues:[]};
    for(const [actor,url,status] of [[undefined,month,401],[student,month,403],[guide,month,200],[guide,"/completion/students/999999/reviews/2026-01",404]] as const){
      const answer=await request(base,url,actor,"POST",signed);
      console.info("POST",url,"actor",actor?.id??"anonymous",JSON.stringify(signed),answer.status,JSON.stringify(answer.body));
      assert.equal(answer.status,status);
    }
    assert.equal((await request(base,month,guide,"POST",signed)).status,200);
    const ready=await request(base,final,accounts.hod0);
    assert.equal(ready.body.status,"Awaiting final review",JSON.stringify(ready.body));
    const approve={outcome:"approved",references:{procedures:String(log.id)},expectedToken:ready.body.preview,requestKey:crypto.randomUUID(),issues:[]};
    for(const [actor,url,status] of [[undefined,final,401],[guide,final,403],[accounts.hod0,final,200],[accounts.hod0,"/completion/students/999999/reviews/final",404]] as const){
      const answer=await request(base,url,actor,"POST",approve);
      console.info("POST",url,"actor",actor?.id??"anonymous",JSON.stringify(approve),answer.status,JSON.stringify(answer.body));assert.equal(answer.status,status);
    }
    const printed=await request(base,final+"?print=1",student);
    assert.equal(printed.body.status,"approved",JSON.stringify(printed.body));assert.ok(printed.body.printToken);
    await db.update(procedureLogsTable).set({diagnosis:"revised fixture"}).where(eq(procedureLogsTable.id,log.id));
    assert.equal((await request(base,month,student)).body.status,"Changed since review");
    assert.equal((await request(base,final,student)).body.status,"Interim");
    for (const [actor,version,expected] of [[undefined,2,401],[guide,2,403],[accounts.hod0,99,404],[accounts.hod0,2,200]] as const) {
      const url="/completion/policy/"+version+"/suspend";
      const response=await request(base,url,actor,"POST",{});
      console.info("POST",url,"actor",actor?.id??"anonymous","{}",response.status,JSON.stringify(response.body));
      assert.equal(response.status,expected);
    }
    assert.equal((await request(base,final,student)).body.status,"Suspended");
    assert.equal((await request(base,month,guide,"POST",signed)).status,409);
    const correction={expectedVersion:3,cohort:"2026",effectiveFrom:"2026-01-01",schedule,targets:[{id:type.id,required:1,roles:["performed_independently"]}]};
    assert.equal((await request(base,"/completion/policy",accounts.hod0,"POST",correction)).status,409);
    assert.equal((await request(base,"/completion/policy",accounts.hod0,"POST",{...correction,resume:true})).status,200);
    const resumed=await request(base,final,student);
    assert.equal(resumed.body.status,"Interim");
    assert.equal(resumed.body.history.length,1);
    assert.equal(resumed.body.months[0].status,"Changed since review");
    const febPolicy={...firstPolicy,expectedVersion:4,cohort:"fixture-leap-year",effectiveFrom:"2024-02-01",schedule:{...schedule,startMonth:"2024-02",endMonth:"2024-03"}};
    assert.equal((await request(base,"/completion/policy",accounts.hod0,"POST",febPolicy)).status,200);
    await db.update(students).set({batch:febPolicy.cohort}).where(eq(students.id,student.studentId!));
    const feb=path+"/reviews/2024-02", march=path+"/reviews/2024-03";
    const empty=await request(base,feb,guide);
    assert.deepEqual(empty.body.gaps,["Monthly activity evidence outstanding"]);
    assert.equal((await request(base,feb,guide,"POST",{...signed,expectedToken:empty.body.preview,requestKey:crypto.randomUUID()})).status,400);
    await db.update(procedureLogsTable).set({date:"2024-02-29"}).where(eq(procedureLogsTable.id,log.id));
    const leap=await request(base,feb,guide);
    assert.equal(leap.body.members.length,1);
    assert.equal(leap.body.members[0].activity,"2024-02-29");
    assert.equal((await request(base,feb,guide,"POST",{...signed,expectedToken:empty.body.preview,requestKey:crypto.randomUUID()})).status,409);
    assert.equal((await request(base,feb,guide,"POST",{...signed,expectedToken:leap.body.preview,requestKey:crypto.randomUUID()})).status,200);
    await db.update(procedureLogsTable).set({date:"2024-03-01"}).where(eq(procedureLogsTable.id,log.id));
    assert.equal((await request(base,feb,guide)).body.status,"Changed since review");
    assert.equal((await request(base,march,guide)).body.members.length,1);
    await db.update(procedureLogsTable).set({deletedAt:new Date()}).where(eq(procedureLogsTable.id,log.id));
    assert.equal((await request(base,march,guide)).body.members.length,0);
    await db.update(students).set({mentorId:null}).where(eq(students.id,student.studentId!));
    assert.equal((await request(base,feb,guide)).status,403);
    assert.equal((await request(base,feb,student)).body.history.length,1);
    // A rehearsal mirror shares the source catalogue but owns its own people and decisions.
    const [mirror]=await db.insert(departmentsTable).values({name:"Fixture mirror",code:"fixture-mirror",collegeId:college.id,isTest:true,configSourceDepartmentId:student.departmentId}).returning();
    await db.update(usersTable).set({departmentId:mirror.id}).where(eq(usersTable.id,accounts.hod2.id));
    assert.equal((await request(base,"/completion/policy",accounts.hod2)).body.enrolled,true);
    assert.equal((await request(base,"/completion/catalogue",accounts.hod2)).status,403);
    assert.equal((await request(base,final,accounts.hod2)).status,403);
    assert.equal((await request(base,"/superadmin/departments/"+mirror.id+"/completion-enrolment?collegeId="+college.id,admin,"POST",{})).status,403);
  } finally { server.close(); }
});

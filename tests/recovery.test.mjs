import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {agent} from "../recovery.mjs";

const example = name => JSON.parse(readFileSync(new URL(`../examples/recovery-${name}.json`,import.meta.url),"utf8"));
const record=(data,id)=>data.records.find(r=>r.id===id).data;
function investigate(pack) {
  const successfulReads=new Set();
  const calls=[];
  const value=agent.run({
    root:pack.root,
    read(id,kind){
      calls.push(id);
      const r=pack.records.find(value=>value.id===id);
      if (!r) return null;
      assert.equal(r.kind,kind);
      successfulReads.add(id);
      return structuredClone(r.data);
    },
    note(text){assert.equal(typeof text,"string");},
  });
  for (const f of value.findings) {
    assert.ok(f.refs.every(id=>successfulReads.has(id)),JSON.stringify(f));
  }
  return {...value,calls};
}
function verdict(r,title) {
  const matching=r.findings.filter(f=>f.title===title);
  assert.equal(matching.length,1,title);
  return matching[0].status;
}

test("fast data restore alone does not establish business recovery",()=>{
  const r=investigate(example("fast-unproven"));
  assert.equal(verdict(r,"Measured rehearsal within its time objective"),"verified");
  assert.equal(verdict(r,"Business recovery unverified"),"gap");
  assert.deepEqual(r.calls,["change","rehearsal-a","journey-a"]);
});

test("a successful slow recovery contradicts the declared objective",()=>{
  const r=investigate(example("slow"));
  assert.equal(verdict(r,"Recovery time objective exceeded"),"contradicted");
  assert.equal(verdict(r,"Business check passed in this rehearsal"),"verified");
});

test("finished at the limit and verified the correct journey",()=>{
  const r=investigate(example("ready"));
  assert.equal(r.findings.length,3);
  assert.ok(r.findings.every(f=>f.status==="verified"));
  assert.match(r.summary,/does not authorize/);
});

test("a previous artifact for a different candidate cannot clear the gate",()=>{
  const pack=example("ready");
  record(pack,"rehearsal-a").candidate="inventory-v39";
  const r=investigate(pack);
  assert.equal(verdict(r,"Rehearsal outside the required recovery scope"),"gap");
  assert.ok(!r.calls.includes("journey-a"),"Do not fetch irrelevant business assessments");
});

test("a successful code rollback does not establish incompatible-data recovery",()=>{
  const pack=example("fast-unproven");
  record(pack,"rehearsal-a").mode="rollback";
  record(pack,"rehearsal-a").target="inventory-v41";
  const r=investigate(pack);
  assert.equal(verdict(r,"No matching recovery rehearsal"),"gap");
  assert.ok(r.findings.some(f=>/reverting application code does not demonstrate/.test(f.detail)));
});

test("a mismatched rehearsal reference makes a green business verification a gap",()=>{
  const pack=example("ready");
  record(pack,"journey-a").rehearsal="rehearsal-b";
  assert.equal(verdict(investigate(pack),"Business check does not match the rehearsal"),"gap");
});

test("do not infer time compliance from a short failed and separately green attempt",()=>{
  const pack=example("ready");
  record(pack,"rehearsal-a").outcome="failed";
  record(pack,"rehearsal-a").measuredSeconds=20;
  const r=investigate(pack);
  assert.equal(verdict(r,"Time to successful recovery not established"),"gap");
  assert.equal(verdict(r,"Rehearsal reported failure"),"contradicted");
});

test("actively preserve a matching failure even if another rehearsal passed",()=>{
  const pack=example("ready");
  record(pack,"change").rehearsalRefs.push("rehearsal-b");
  const failedTrial=structuredClone(pack.records.find(r=>r.id==="rehearsal-a"));
  failedTrial.id="rehearsal-b";
  failedTrial.data.verificationRef="journey-b";
  const failedVerification=structuredClone(pack.records.find(r=>r.id==="journey-a"));
  failedVerification.id="journey-b";
  failedVerification.data.rehearsal="rehearsal-b";
  failedVerification.data.result="failed";
  pack.records.push(failedTrial,failedVerification);
  const r=investigate(pack);
  assert.equal(verdict(r,"Business check failed"),"contradicted");
  assert.equal(verdict(r,"Business check passed in this rehearsal"),"verified");
});

test("unknown compatibility is not assumed to be safe for app rollback",()=>{
  const pack=example("ready");
  record(pack,"change").changeType="unknown";
  const r=investigate(pack);
  assert.equal(verdict(r,"Recovery path not established"),"gap");
  assert.deepEqual(r.calls,["change"]);
});

test("missing objective does not make a positive duration pass",()=>{
  const pack=example("ready");
  delete record(pack,"change").objectiveSeconds;
  const r=investigate(pack);
  assert.equal(verdict(r,"Recovery time objective unspecified"),"gap");
  assert.ok(r.findings.every(f=>!/within its time objective/.test(f.title)));
});

for (const [title,completed,checked,expected] of [
  ["check before completion",200,199,"gap"],
  ["incomplete time pair",200,undefined,"gap"],
  ["ambiguous time value","100",200,"gap"],
  ["check after completion",200,201,"verified"]
]) test("recovery ordering · "+title,()=>{
  const pack=example("ready");
  record(pack,"rehearsal-a").completedAtMs=completed;
  if (checked !== undefined) record(pack,"journey-a").checkedAtMs=checked;
  const r=investigate(pack);
  assert.equal(verdict(r,expected==="gap"?"Verification timing unproven":"Business check passed in this rehearsal"),expected);
});

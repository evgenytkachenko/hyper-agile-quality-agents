import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {approval,receipt,refundAgents,refundPacket,reviewRefund} from "../refund.mjs";
import {evaluate} from "../runtime.mjs";

const cwd=fileURLToPath(new URL("..",import.meta.url));
const cli=(...args)=>spawnSync(process.execPath,["run.mjs",...args],{cwd,encoding:"utf8"});
const yes="verified", no="contradicted", gap="gap";
const expected={quote:[no,yes],empty:[yes,no],missing:[yes,gap],amount:[no,yes],
  match:[yes,yes],duplicate:[yes,no],unknown:[gap,yes],late:[no,yes]};
for(const [sample,statuses] of Object.entries(expected)){
  for(const [i,agent] of refundAgents.entries())test(sample+" — "+agent.id+" CLI and browser agree",()=>{
    const result=cli(agent.id,"--sample",sample,"--json");
    assert.equal(result.status,0,result.stderr);
    const actual=JSON.parse(result.stdout);
    const web=reviewRefund(sample).reports[i];
    for(const key of ["findings","title","summary","trace","agent"])assert.deepEqual(actual[key],web[key]);
    assert.equal(actual.findings[0].status,statuses[i]);
    assert.equal(actual.reads,3);
    for(const ref of actual.findings[0].refs)assert.ok(actual.sources.some(s=>s.id===ref));
    const forbidden=i?["request","decision"]:["message","ledger"];
    assert.ok(!actual.trace.some(row=>forbidden.includes(row.id)));
  });
}
function run(agent,change) {
  const p=refundPacket("match");
  change(Object.fromEntries(p.records.map(r=>[r.id,r.data])),p);
  const report=evaluate(JSON.stringify(p),agent);
  assert.ok(!report.stopReason);
  return report.findings[0].status;
}
for(const agent of refundAgents) {
  test(agent.id+" requires an isolated exercise with unique links",()=>{
    assert.equal(run(agent,r=>r.plan.isolated=false),gap);
    assert.equal(run(agent,r=>r.plan.decisionRef="ledger"),gap);
    assert.equal(run(agent,(_,p)=>p.records.shift()),gap);
  });
  test(agent.id+" enforces budget and types",()=>{
    const p=refundPacket("match");
    assert.equal(evaluate(JSON.stringify(p),agent,{maxReads:2}).stopReason,"budget");
    p.records[agent===approval?1:3].kind="other";
    assert.equal(evaluate(JSON.stringify(p),agent).stopReason,"kind");
  });
  for(const ref of agent===approval?["decision","request"]:["message","ledger"]) {
    for(const k of ["test","build","conversation","customer"])test(agent.id+" excludes foreign "+ref+" "+k,()=>{
      assert.equal(run(agent,r=>r[ref][k]="unrelated"),gap);
    });
  }
}
for(const [label,change,status=gap] of [
  ["decline",r=>r.decision.intent="decline",no],
  ["concurrent decision",r=>r.decision.at=10,no],
  ["earlier approval",r=>r.decision.at=9,yes],
  ["different destination",r=>r.request.destination="credit",no],
  ["wrong order",r=>r.request.order="R-205",no],
  ["history ends too soon",r=>r.decision.through=9],
  ["undated decision",r=>delete r.decision.at],
  ["incomplete decision history",r=>r.decision.complete=false],
  ["invalid decision",r=>r.decision.intent="maybe"],
  ["bad amount",r=>r.decision.cents=-1],
  ["unsupported currency",r=>r.request.currency="MXN"],
  ["fractional minor units",r=>r.request.cents=100.005],
  ["draft only",r=>r.request.sent=false],
  ["missing order",r=>delete r.request.order]
])test("approval / "+label,()=>assert.equal(run(approval,change),status));
for(const [label,change,status=gap] of [
  ["unrelated order",r=>r.ledger.postings[0].order="R-111",no],
  ["wrong destination",r=>r.ledger.postings[0].destination="credit",no],
  ["wrong amount",r=>r.ledger.postings[0].cents=4700,no],
  ["exact cutoff",r=>r.ledger.postings[0].at=20,yes],
  ["future entry",r=>r.ledger.postings[0].at=21],
  ["missing ID",r=>delete r.ledger.postings[0].id],
  ["repeated row",r=>r.ledger.postings.push(r.ledger.postings[0])],
  ["unknown state",r=>r.ledger.postings=[null]],
  ["missing claim",r=>delete r.message.claim],
  ["pending claim",r=>r.message.claim="pending"],
  ["partial ledger",r=>r.ledger.complete=false],
  ["different cutoff",r=>r.ledger.asOf=19],
  ["incomplete empty list",r=>{r.ledger.complete=false;r.ledger.postings=[];}],
  ["nonpositive amount",r=>r.message.cents=0],
  ["negative time",r=>r.ledger.postings[0].at=-1]
])test("receipt / "+label,()=>assert.equal(run(receipt,change),status));
test("sample names stay scoped to the matching investigator",()=>{
  assert.throws(()=>reviewRefund("arbitrary"));
  for(const [id,sample] of [["approval","mismatch"],["receipt","control"],["ci","match"],["refresh","duplicate"]])
    assert.equal(cli(id,"--sample",sample).status,2);
});

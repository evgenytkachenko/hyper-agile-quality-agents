import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {caseAgents, casePacket, inspectCase, variants} from "../incidents.mjs";
import {evaluate} from "../runtime.mjs";

const run = (name, change, variant="fixed", options={}) => {
  const p = casePacket(name,variant);
  change(Object.fromEntries(p.records.map(r => [r.id,r.data])), p);
  return evaluate(JSON.stringify(p),caseAgents.find(a => a.id === name),options);
};
const expected = {fixed:"evidence-found",mismatch:"contradicted",partial:"incomplete",control:"contradicted"};
const cwd = fileURLToPath(new URL("..",import.meta.url));
for (const agent of caseAgents) {
  const name = agent.id;
  for (const variant of variants) test(name + " / " + variant + " matches the browser including record IDs", () => {
    const cli = spawnSync(process.execPath,["run.mjs",name,"--sample",variant,"--json"],{cwd,encoding:"utf8"});
    assert.equal(cli.status,0,cli.stderr);
    const report = JSON.parse(cli.stdout);
    const web = inspectCase(name,variant);
    assert.equal(report.disposition,expected[variant]);
    for (const field of ["disposition","summary","findings","trace","title"]) assert.deepEqual(report[field],web[field]);
    for (const f of report.findings) for (const ref of f.refs) assert.ok(report.sources.some(r => r.id === ref));
    if (variant === "partial") assert.ok(report.trace.some(r => r.result === "missing"));
  });
  test(name + " respects the read limit", () => {
    const result=run(name,()=>{},"fixed",{maxReads:1});
    assert.equal(result.disposition,"incomplete");
    assert.equal(result.stopReason,"budget");
  });
  test(name + " rejects missing or unscoped evidence", () => {
    for (const change of [
      rows=>{rows.plan.isolated=false;}, (_,p)=>p.records.shift(), (_,p)=>{p.records[1].data.build="old";},
      (_,p)=>{p.records[1].data.test="another";}, (_,p)=>{p.records[1].kind="unknown";}
    ]) assert.equal(run(name,change).disposition,"incomplete");
  });
}
for (const [name, cases] of Object.entries({
  activation:[
    ["minimum hit count is inclusive", r=>r.counts.hits=10, "evidence-found"],
    ["one below minimum", r=>r.counts.hits=9, "contradicted"],
    ["one failed execution", r=>r.counts.errors=1, "contradicted"],
    ["policy mismatch", r=>r.activation.policy="wrong"],
    ["a different code path", r=>r.counts.path="other"],
    ["observations after expansion", r=>r.counts.until++],
    ["observations before activation", r=>r.counts.from--],
    ["different cohort", r=>r.counts.cohort="all"],
    ["activation before pilot", r=>r.plan.start=61],
    ["hit count larger than request count", r=>r.counts.requests=10],
    ["impossible error count", r=>r.counts.errors=41],
    ["non-integral count", r=>r.counts.hits=10.5],
    ["truncated counts", r=>r.counts.complete=false],
  ],
  refresh:[
    ["wrong active version after rejection", r=>r.oversize.active="v2","contradicted"],
    ["crash then recovery", r=>r.oversize.action="crashed","contradicted"],
    ["last refresh failed to apply", r=>r.last.active="v1","contradicted"],
    ["wrong file size", r=>r.oversize.entries=64],
    ["different reader", r=>r.last.reader="other"],
    ["out-of-order samples", r=>r.oversize.at=120],
    ["repeated versions", r=>r.plan.versions[1]="v1"],
    ["repeated evidence", r=>r.plan.sequence[1]="first"],
    ["overflow", r=>r.plan.limit=Number.MAX_SAFE_INTEGER],
    ["unknown restarts", r=>delete r.oversize.restarts],
  ],
  backlog:[
    ["deadline inclusive", r=>r["receipt-A"].at=360, "evidence-found"],
    ["still pending by the deadline", r=>r["receipt-A"].state="pending","contradicted"],
    ["waiting before the deadline", r=>r["receipt-B"].state="pending"],
    ["replacement job", r=>r["receipt-A"].job="D"],
    ["wrong queue", r=>r["receipt-B"].queue="other"],
    ["accepted after resumption", r=>r.waiting.jobs[0].accepted=301],
    ["receipt before resume", r=>r["receipt-A"].at=299],
    ["invalid time", r=>r["receipt-A"].at=null],
    ["incomplete manifest", r=>r.waiting.complete=false],
    ["no jobs", r=>r.waiting.jobs=[]],
    ["duplicate job", r=>r.waiting.jobs[1].job="A"],
    ["duplicate reference", r=>r.waiting.jobs[1].outcomeRef="receipt-A"],
    ["overflow", r=>r.plan.allowance=Number.MAX_SAFE_INTEGER],
  ],
})) for (const [label,change,disposition="incomplete"] of cases) {
  test(name + " / " + label,()=>assert.equal(run(name,change).disposition,disposition));
}
test("a missing receipt cannot hide another job's expiry",()=>{
  const r = run("backlog",(_,p)=>p.records.pop(),"mismatch");
  assert.equal(r.disposition,"contradicted");
  assert.deepEqual(r.findings.map(f=>f.status),["contradicted","verified","gap"]);
});
test("cannot request arbitrary packets or case names in the viewer",()=>{
  assert.throws(()=>inspectCase("activation","unlisted"));
  assert.throws(()=>inspectCase("other","fixed"));
});
test("sample shortcuts only apply to their own agents",()=>{
  for(const [name,sample] of [["ci","fixed"],["refresh","unknown"],["recovery","partial"]])
    assert.equal(spawnSync(process.execPath,["run.mjs",name,"--sample",sample],{cwd}).status,2);
});

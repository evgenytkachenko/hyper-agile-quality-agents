import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {evaluate} from "../runtime.mjs";
import {agent} from "../ci.mjs";

const packet = (slug) => JSON.parse(readFileSync(new URL(`../examples/ci-${slug}.json`,import.meta.url),"utf8"));
function exec(p) {
  const reads=[], notes=[];
  const result=agent.run({
    root:p.root, note:(msg)=>notes.push(msg),
    read(id,kind) {
      assert.ok(agent.requiredKinds.includes(kind));
      reads.push(id);
      const match=p.records.find(r=>r.id===id);
      if(!match) return null;
      assert.equal(match.kind,kind);
      return structuredClone(match.data);
    }
  });
  for (const f of result.findings) {
    assert.ok(f.refs.every(ref=>reads.includes(ref)));
    assert.ok(f.refs.every(ref=>p.records.some(r=>r.id===ref)));
  }
  return {result, reads, notes};
}
const byTitle = (result,name) => result.findings.find(f=>f.title===`release-validation / ${name}`);

test("a stale pass does not clear a skipped check, and missing evidence stays a gap",()=>{
  const {result,reads,notes}=exec(packet("stale-skip"));
  assert.equal(byTitle(result,"checkout-intent").status,"verified");
  assert.equal(byTitle(result,"resume-checkout").status,"gap");
  assert.match(byTitle(result,"resume-checkout").detail,/skipped/);
  assert.match(byTitle(result,"resume-checkout").detail,/They do not verify this revision/);
  assert.equal(byTitle(result,"returns-smoke").status,"gap");
  assert.match(byTitle(result,"returns-smoke").detail,/does not prove/);
  assert.ok(!reads.includes("old-resume-pass"));
  assert.ok(notes.some(n=>n.includes("different revision")));
  assert.match(result.summary,/1 verified, 0 failed, 2 with a gap/);
});

test("overall green and a later pass do not erase exact failure evidence",()=>{
  const {result}=exec(packet("failing"));
  const issue = byTitle(result,"resume-checkout");
  assert.equal(issue.status,"contradicted");
  assert.deepEqual(issue.refs,["change","green-summary","retry-run","resume-failed","resume-passed"]);
  assert.match(issue.detail,/overall success/);
  assert.match(issue.detail,/does not establish which attempt supersedes/);
  assert.match(result.summary,/1 verified, 1 failed, 0 with a gap/);
});

test("the clean packet verifies both required checks without claiming release approval",()=>{
  const {result}=exec(packet("clean"));
  assert.equal(result.findings.length,2);
  assert.ok(result.findings.every(f=>f.status==="verified"));
  assert.match(result.summary,/not a release decision/);
});

test("wrong-scope attempts are not opened",()=>{
  const p=packet("clean");
  p.records[1].data.scope="another-market/checkout";
  const {result,reads}=exec(p);
  assert.equal(byTitle(result,"receipt-total").status,"gap");
  assert.equal(byTitle(result,"resume-checkout").status,"gap");
  assert.ok(!reads.includes("receipt-pass"));
});

test("artifact with another run ID or revision cannot establish a pass",()=>{
  const p=packet("clean");
  p.records[2].data.runId="other-run";
  p.records[3].data.revision="old-revision";
  const {result}=exec(p);
  assert.equal(byTitle(result,"receipt-total").status,"gap");
  assert.equal(byTitle(result,"resume-checkout").status,"gap");
  assert.equal(result.findings.filter(f=>f.title.includes("provenance")).length,2);
});

test("an omitted referenced artifact is explicit but is not cited as observed",()=>{
  const p=packet("clean");
  p.records=p.records.filter(r=>r.id!=="receipt-pass");
  const {result,reads}=exec(p);
  assert.equal(byTitle(result,"receipt-total").status,"gap");
  assert.ok(reads.includes("receipt-pass"));
  const issue=result.findings.find(f=>f.title==="Listed check artifact not supplied");
  assert.deepEqual(issue.refs,["matching-run"]);
});

test("duplicate references are opened only once; conflicting outcomes stay separate",()=>{
  const p=packet("failing");
  p.records[0].data.runRefs.push("green-summary");
  p.records[1].data.resultRefs.push("resume-failed");
  const {result,reads}=exec(p);
  assert.equal(reads.filter(x=>x==="green-summary").length,1);
  assert.equal(reads.filter(x=>x==="resume-failed").length,1);
  assert.equal(byTitle(result,"resume-checkout").status,"contradicted");
});

test("malformed requirements and invalid current evidence fail closed",()=>{
  const p=packet("clean");
  p.records[0].data.checks.push({...p.records[0].data.checks[0]});
  assert.throws(()=>exec(p),/Duplicate required CI check/);
  const bad=packet("clean");
  bad.records[3].data.outcome="maybe";
  assert.throws(()=>exec(bad),/Unknown CI check outcome/);
});

test("a completely verified current packet is not made incomplete by an old or unrelated run",()=>{
  const p=packet("clean");
  const old=packet("stale-skip").records[1];
  p.records.push(old);
  p.records[0].data.runRefs.push(old.id);
  const {result,reads}=exec(p);
  assert.equal(result.findings.length,2);
  assert.ok(result.findings.every(f=>f.status==="verified"));
  assert.ok(!reads.includes("old-resume-pass"));
});

test("missing target stays actionable through the full runtime",()=>{
  const p=packet("clean");
  p.records.shift();
  const report=evaluate(JSON.stringify(p),agent);
  assert.equal(report.disposition,"incomplete");
  assert.equal(report.findings[0].title,"Target change missing");
  assert.deepEqual(report.findings[0].refs,[]);
  assert.equal(report.reads,1);
});

import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {inventory,renewal,retailPacket,rehearse,runs} from "../retail.mjs";
import {evaluate} from "../runtime.mjs";

const base = new URL("../", import.meta.url);
function run(agent, edit = () => {}, sample = "fixed", maxReads = 40) {
  const packet = retailPacket(agent.id,sample);
  const data = Object.fromEntries(packet.records.map(({id,data}) => [id,data]));
  edit(data,packet);
  const result = evaluate(JSON.stringify(packet),agent,{maxReads});
  for(const f of result.findings){
    for(const id of f.refs) assert.ok(result.sources.some(r => r.id === id));
  }
  return result;
}
for(const agent of [inventory,renewal]){
  for(const [example,expected] of Object.entries({mismatch:"contradicted",partial:"incomplete",fixed:"evidence-found"})){
    test(agent.id+" "+example+" through CLI",()=>{
      const child = spawnSync(process.execPath,["run.mjs",agent.id,"--sample",example,"--json"],
        {cwd:fileURLToPath(base),encoding:"utf8"});
      assert.equal(child.status,0);
      const result=JSON.parse(child.stdout);
      assert.equal(result.disposition,expected);
      assert.deepEqual(result.findings,run(agent,undefined,example).findings);
    });
  }
  test(agent.id+" incomplete read cannot pass",()=>{
    const result=run(agent, undefined, "fixed",2);
    assert.equal(result.stopReason,"budget");
    assert.equal(result.disposition,"incomplete");
  });
  test(agent.id+" malformed evidence type stops the investigation",()=>{
    assert.equal(run(agent,(_,p)=>p.records[1].kind="wrong").stopReason,"kind");
  });
  test(agent.id+" all evidence links are material",()=>{
    const n=run(agent).sources.length;
    for(let i=0;i<n;i++)assert.equal(run(agent,(_,p)=>p.records.splice(i,1)).disposition,"incomplete");
  });
}

for(const [name,edit] of Object.entries({
  "SKU mismatch":d=>d["feed-2"].sku="JACKET-NAVY-L",
  "unrelated warehouse":d=>d["web-stock"].location="DC-3",
  "stale storefront":d=>d["web-stock"].build="stock-42",
  "same delivery":d=>d["feed-2"].delivery="batch-5",
  "different event":d=>d["feed-1"].event="E-317",
  "unequal quantity":d=>d["feed-1"].delta=1,
  "replacement snapshot":d=>d.launch.mode="snapshot",
  "mixed movements":d=>d["web-stock"].otherMovements=1,
  "stock read too early":d=>d["web-stock"].after.pop(),
  "unsafe quantity":d=>d.launch.before=Number.MAX_SAFE_INTEGER,
  "negative sellable":d=>d["web-stock"].sellable=-1,
  "rejected import":d=>d["feed-1"].accepted=false
})) test("inventory gap · "+name,()=>{
  assert.equal(run(inventory,edit).disposition,"incomplete");
});
test("inventory stops before the balance when identity is uncertain",()=>{
  assert.equal(run(inventory,d=>d["feed-2"].test="other").reads,3);
});
test("inventory shortfall is a mismatch too",()=>{
  const result=run(inventory,d=>d["web-stock"].sellable=9);
  assert.equal(result.disposition,"contradicted");
  assert.match(result.findings.at(-1).detail,/3 under/);
});

for(const [name, edit] of Object.entries({
  "different cycle":d=>d.partner.cycle="C-13",
  "unknown order mapping":d=>d.orders.entries[0].id="O-44",
  "separate subscription":d=>d.payments.subscription="S-1",
  "wrong build":d=>d.orders.build="renew-17",
  "wrong retry":d=>d.partner.afterRetry="req-3",
  "no timeout":d=>d.requests.firstResult="ok",
  "different key":d=>d.requests.retryKey="K-905",
  "split fulfillment":d=>d.autoship.contract="split",
  "open capture window":d=>d.payments.closed=false,
  "ambiguous capture":d=>d.payments.entries.push({id:"P-56",order:"O-32"}),
  "same request":d=>d.requests.first=d.requests.retry,
  "unavailable order feed":d=>d.autoship.ordersRef="unknown"
})) test("renewal gap · "+name,()=>assert.equal(run(renewal,edit).disposition,"incomplete"));
test("duplicate callback for one capture counts once",()=>{
  assert.equal(run(renewal,d=>d.payments.entries.push({...d.payments.entries[0]})).disposition,"evidence-found");
});
test("detect two captures even with incomplete fulfillment",()=>{
  const r=run(renewal,d=>d.payments.entries.push({id:"P-57",order:"O-71"}),"partial");
  assert.equal(r.disposition,"contradicted");
  assert.equal(r.findings.at(-1).status,"gap");
});
test("two different shipments cannot be dismissed as callbacks",()=>{
  const r=run(renewal,d=>d.partner.entries.push({id:"W-24",order:"O-71"}));
  assert.equal(r.disposition,"contradicted");
});
test("an empty complete export differs from an incomplete export",()=>{
  for(const closed of [false,true]){
    assert.equal(run(renewal,d=>{d.partner.entries=[];d.partner.closed=closed;}).disposition,closed?"contradicted":"incomplete");
  }
});
test("one effect for the wrong order fails the contract",()=>{
  assert.equal(run(renewal,d=>d.partner.entries[0].order="O-40").disposition,"contradicted");
});
test("conflicting orders keep the capture link unresolved",()=>{
  const r=run(renewal,undefined,"mismatch");
  assert.deepEqual(r.findings.map(f=>f.status),["verified","contradicted","gap","contradicted"]);
  assert.match(r.findings[2].detail,/Observed 1 distinct/);
});

for (const agent of [inventory,renewal]) {
  for (const sample of runs) test("browser and runtime agree · "+agent.id+" "+sample,()=>{
    const view=rehearse(agent.id,sample);
    const ref=run(agent,undefined,sample);
    assert.deepEqual(view.findings,ref.findings);
    assert.deepEqual(view.trace,ref.trace);
    assert.equal(view.disposition,ref.disposition);
  });
}
test("distinct movements are outside the replay contract",()=>{
  assert.equal(rehearse("inventory","control").disposition,"incomplete");
});
test("repeated fulfillment callback is counted once",()=>{
  assert.equal(rehearse("renewal","control").disposition,"evidence-found");
});
test("quantity can vary, with boundaries enforced",()=>{
  for(const amount of [1,17,50]) {
    assert.equal(rehearse("inventory","fixed",amount).disposition,"evidence-found");
    assert.equal(rehearse("inventory","mismatch",amount).packet.records.at(-1).data.sellable,4+2*amount);
  }
  for(const invalid of [0,1.1,51,NaN,"8"]) assert.throws(()=>rehearse("inventory","fixed",invalid));
});

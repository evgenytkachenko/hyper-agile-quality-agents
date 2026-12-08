import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("..",import.meta.url));
const run=(...args)=>spawnSync(process.execPath,["run.mjs",...args],{cwd:root,encoding:"utf8"});
for (const [agent,name,expected] of [
  ["ci","ci-clean","evidence-found"],
  ["ci","ci-failing","contradicted"],
  ["ci","ci-stale-skip","incomplete"],
  ["recovery","recovery-ready","evidence-found"],
  ["recovery","recovery-slow","contradicted"],
  ["recovery","recovery-fast-unproven","incomplete"],
]) test("CLI "+name+" → "+expected,()=>{
  const path="examples/"+name+".json";
  const result=run(agent,path,"--json");
  assert.equal(result.status,0,result.stderr);
  const data=JSON.parse(result.stdout);
  assert.equal(data.disposition,expected);
  assert.equal(data.packetSha256,createHash("sha256").update(readFileSync(new URL("../"+path,import.meta.url))).digest("hex"));
  for(const f of data.findings)for(const id of f.refs)assert.ok(data.trace.some(row=>row.result==="observed"&&row.id===id));
});
test("CLI rejects unknown investigators and invalid input, and reports budget exhaustion",()=>{
  assert.equal(run("unknown","examples/ci-clean.json").status,2);
  assert.equal(run("ci","examples").status,2);
  assert.equal(run("ci","examples/ci-clean.json","--max-reads","+5").status,2);
  const result=run("ci","examples/ci-clean.json","--json","--max-reads","1");
  assert.equal(result.status,0);
  assert.equal(JSON.parse(result.stdout).stopReason,"budget");
});

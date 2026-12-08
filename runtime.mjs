import {createHash} from "node:crypto";

const MAX_BYTES=524288;
const MAX_RECORDS=250;
const label=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const statuses=new Set(["verified","gap","contradicted"]);
const hash=value=>createHash("sha256").update(value).digest("hex");
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const display=value=>{
  if(typeof value!=="string"||!value.trim()||value.length>1200) throw new Error("Invalid display field");
  // Do not pass terminal controls, multiline tool instructions, or bidi overrides into output.
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ");
};
const exact=(value, keys)=>object(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
class InvestigationStop extends Error {
  constructor(code){super(code);this.code=code;}
}
const message={
  budget:"The read budget ended before the review was complete. Narrow the packet or raise the budget.",
  kind:"A referenced record does not have the expected evidence type. Correct the evidence link and rerun.",
  denied:"The investigator requested a record type outside its read permissions.",
  unavailable:"The evidence or investigator output did not match the expected format. Review the packet and run again.",
};

export function evaluate(raw, agent, {maxReads=40}={}) {
  if (!Number.isInteger(maxReads)||maxReads<1||maxReads>100) throw new Error("Read limit must be from 1 to 100.");
  if (typeof raw!=="string" || Buffer.byteLength(raw)>MAX_BYTES) throw new Error("Packet exceeds 512 KiB or is not text.");
  const envelope=JSON.parse(raw);
  if (!exact(envelope,["schema","root","records"])||envelope.schema!=="haq-pilot-v1"||typeof envelope.root!=="string"||!label.test(envelope.root)||!Array.isArray(envelope.records)||envelope.records.length>MAX_RECORDS) throw new Error("Use a haq-pilot-v1 packet with at most 250 records.");
  const records=new Map();
  for (const r of envelope.records) {
    if(!exact(r,["id","kind","data"])||typeof r.id!=="string"||typeof r.kind!=="string"||!label.test(r.id)||!label.test(r.kind)||!object(r.data)||records.has(r.id)) throw new Error("All evidence records need unique IDs, a kind, and an object as data.");
    records.set(r.id,r);
  }
  const trace=[];
  const seen=new Map();
  const kinds=new Set(agent.requiredKinds);
  let used=0;
  const session=Object.freeze({
    root:envelope.root,
    read(id,kind){
      if(typeof id!=="string"||!label.test(id)||!kinds.has(kind)){
        trace.push({step:"read",result:"denied"});
        throw new InvestigationStop("denied");
      }
      if(used===maxReads){
        trace.push({step:"read",id,kind,result:"budget"});
        throw new InvestigationStop("budget");
      }
      used++;
      const record=records.get(id);
      if(!record){trace.push({step:"read",id,kind,result:"missing"});return null;}
      if(record.kind!==kind){trace.push({step:"read",id,kind,result:"type mismatch"});throw new InvestigationStop("kind");}
      trace.push({step:"read",id,kind,result:"observed"});
      seen.set(id,{id,kind,sha256:hash(JSON.stringify(record))});
      return structuredClone(record.data);
    },
    note(value){if(trace.length>200)throw new InvestigationStop("budget");trace.push({step:"branch",detail:display(value)});},
  });

  const common={schema:"haq-pilot-report-v1",agent:agent.id,title:agent.title,packetSha256:hash(raw),root:envelope.root,readLimit:maxReads};
  function finish(fields){return {...common,...fields,reads:used,sources:[...seen.values()],trace};}
  try {
    const result=agent.run(session);
    if(!object(result)||!Array.isArray(result.findings)||result.findings.length<1||result.findings.length>80) throw new Error("Invalid investigator result.");
    const findings=result.findings.map(f=>{
      if(!object(f)||!statuses.has(f.status)||!Array.isArray(f.refs)||f.refs.some(id=>!seen.has(id))||f.refs.length>30||(!f.refs.length&&f.status!=="gap")) throw new Error("Invalid finding or unobserved citation.");
      return {status:f.status,title:display(f.title),detail:display(f.detail),refs:[...new Set(f.refs)]};
    });
    const disposition=findings.some(f=>f.status==="contradicted")?"contradicted":findings.some(f=>f.status==="gap")?"incomplete":"evidence-found";
    return finish({disposition,summary:display(result.summary),findings});
  } catch (e) {
    const reason=e instanceof InvestigationStop ? e.code : "unavailable";
    return finish({disposition:"incomplete",summary:message[reason],
      findings:[{status:"gap",title:"Investigation stopped",detail:message[reason],refs:[]}],stopReason:reason});
  }
}

export function render(result) {
  return [
    result.title, result.summary,
    "Review result: "+result.disposition+" (advisory only)",
    "Packet SHA-256: "+result.packetSha256, "",
    ...result.findings.flatMap(f=>[
      "["+f.status+"] "+f.title, "  "+f.detail,
      "  Records: "+(f.refs.join(", ")||"none"), "",
    ]),
    "Read trace ("+result.reads+"/"+result.readLimit+")",
    ...result.trace.map(t=>t.step==="branch"?"  Branch: "+t.detail:"  Read "+(t.id??"[denied]")+" — "+t.result),
    "", "A person owns the release decision. This does not verify source authenticity, production state, or unlisted checks.",
  ].join("\n");
}

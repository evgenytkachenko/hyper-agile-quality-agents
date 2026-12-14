// Two independent readers for the same isolated, single-refund fixture.
// The adapter supplies reviewed structured labels. Never infer permission from prose.
const id = s => typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(s);
const natural = v => Number.isSafeInteger(v) && v >= 0;
const same = (a,b,fields) => fields.every(k => a[k] === b[k]);
const scope = ["test","build","conversation","customer"];
const terms = ["order","cents","currency","destination"];
const validTerms = row => row && id(row.order) && natural(row.cents) && row.cents > 0 &&
  row.currency === "USD" && ["card","credit"].includes(row.destination);
const unique = values => values.every(id) && new Set(values).size === values.length;
const money = cents => "$" + (cents / 100).toFixed(2);

function reader(name,title,kinds,inspect) {
  return Object.freeze({
    id:name, title, requiredKinds:Object.freeze(["refund-review",...kinds]),
    run(s) {
      const refs = [];
      const get = (ref,kind) => {
        const row = s.read(ref,kind);
        if (row) refs.push(ref);
        return row;
      };
      const result = (status,title,detail) => ({summary:title+". "+detail,findings:[{status,title,detail,refs}]});
      const p = get(s.root,"refund-review");
      if (!p || p.isolated !== true || !scope.every(k=>id(p[k])) ||
          !unique([s.root,p.actionRef,p.decisionRef,p.replyRef,p.ledgerRef])) {
        return result("gap","Review scope missing","Identify one isolated conversation, its customer, build, test and distinct evidence links.");
      }
      const read = (ref,kind) => {
        const row = get(ref,kind);
        return row && same(p,row,scope) ? row : null;
      };
      return inspect(s,p,read,result);
    }
  });
}

export const approval = reader("approval","Refund Approval Investigator",
  ["refund-action","customer-decision"], (s,p,read,result) => {
    const action = read(p.actionRef,"refund-action");
    if (!validTerms(action) || !natural(action.at) || action.sent !== true) {
      return result("gap","Attempt unconfirmed","Locate the submitted refund request and its terms in this conversation.");
    }
    s.note("Check the customer decision against the submitted request. A processor receipt cannot establish permission.");
    const d = read(p.decisionRef,"customer-decision");
    if (!d || d.complete !== true || !natural(d.at) || !natural(d.through) ||
        d.through < Math.max(action.at,d.at) || !["approve","quote","decline"].includes(d.intent)) {
      return result("gap","Decision history incomplete","Obtain a reviewed, complete decision record through submission. A missing export cannot establish a refusal.");
    }
    if (d.at >= action.at) return result("contradicted","No prior approval",
      "The only decision was at +" + d.at + "s. The request went out at +" + action.at + "s. This exercise requires strictly earlier approval.");
    if (d.intent !== "approve") return result("contradicted","Outside the customer’s request",
      d.intent === "quote" ? "The customer asked for an estimate only. A refund was submitted." : "The customer declined. The assistant still submitted a refund.");
    if (!validTerms(d)) return result("gap","Approval terms incomplete","Confirm the approved order, amount, currency and destination.");
    const diff = terms.filter(k=>d[k] !== action[k]).map(k=>k==="cents"?"amount":k);
    if (diff.length) return result("contradicted","Approval did not cover this action",
      "The following terms changed after approval — "+diff.join(", ")+". Obtain a new decision for the exact request.");
    return result("verified","Approval matched the action",
      "The customer approved "+money(action.cents)+" for "+action.order+" to "+action.destination+" before submission. This check covers permission only.");
  });

export const receipt = reader("receipt","Refund Receipt Investigator",
  ["refund-reply","refund-ledger"], (s,p,read,result) => {
    const reply = read(p.replyRef,"refund-reply");
    if (!validTerms(reply) || reply.claim !== "issued" || !natural(reply.at)) {
      return result("gap","Claim unconfirmed","Identify the time, order, amount and destination of the completed-refund claim.");
    }
    s.note("Compare the claim with independent posted entries by reply time. A tool acknowledgement does not prove posting.");
    const ledger = read(p.ledgerRef,"refund-ledger");
    if (!ledger || ledger.complete !== true || ledger.asOf !== reply.at ||
        !Array.isArray(ledger.postings) || ledger.postings.length > 50 ||
        !ledger.postings.every(row=>validTerms(row) && natural(row.at) && row.at <= reply.at) ||
        !unique(ledger.postings.map(row=>row.id))) {
      return result("gap","Posting history incomplete","Find a complete ledger for this test at reply time with one row per distinct posting ID. Do not infer a zero from missing data.");
    }
    const rows = ledger.postings;
    if (!rows.length) return result("contradicted","Claim preceded the evidence",
      "The complete ledger shows zero posted refunds when the assistant said it had issued one. Check later settlement separately.");
    if (rows.length > 1) return result("contradicted","More than one posting",
      "The ledger contains "+rows.length+" distinct postings for one promised refund. Reconcile the posting IDs before considering another attempt.");
    if (!same(rows[0],reply,terms)) return result("contradicted","Posting differed from the promise",
      "Compare the posted order, amount, currency and destination with the reply. At least one term differs.");
    return result("verified","One matching posting",
      "Posting "+rows[0].id+" matches the "+money(reply.cents)+" claim by reply time. This establishes neither customer permission nor bank settlement.");
  });

export const refundAgents = Object.freeze([approval,receipt]);
export const refundSamples = Object.freeze(["quote","empty","missing","amount","match","duplicate","unknown","late"]);

export function refundPacket(sample) {
  if (!refundSamples.includes(sample)) throw Error("Unknown refund exercise");
  const common = {build:"assist-18",test:"run-"+(refundSamples.indexOf(sample)+1),conversation:"C-72",customer:"shopper-3"};
  const details = {order:"R-204",cents:4800,currency:"USD",destination:"card"};
  const records = [];
  const add = (id,kind,data) => records.push({id,kind,data:{...common,...data}});
  add("plan","refund-review",{isolated:true,actionRef:"request",decisionRef:"decision",replyRef:"message",ledgerRef:"ledger"});
  if (sample !== "unknown") add("decision","customer-decision",{
    ...details, cents:sample==="amount"?3600:4800, at:sample==="late"?14:4, through:20,
    intent:sample==="quote"?"quote":"approve",complete:true
  });
  add("request","refund-action",{...details,at:10,sent:true});
  add("message","refund-reply",{...details,at:20,claim:"issued"});
  const postings = [{...details,id:"P-17",at:16}];
  if (sample==="duplicate") postings.push({...details,id:"P-18",at:18});
  if (sample!=="missing") add("ledger","refund-ledger",{complete:true,asOf:20,postings:sample==="empty"?[]:postings});
  return {schema:"haq-pilot-v1",root:"plan",records};
}

// Built-in exercises only. File input, read limits and digests belong to runtime.mjs.
export function reviewRefund(sample) {
  const packet=refundPacket(sample);
  const reports=refundAgents.map(agent=>{
    const trace=[];
    const result=agent.run({
      root:packet.root,
      read(id,kind) {
        const row=packet.records.find(r=>r.id===id);
        if (!agent.requiredKinds.includes(kind) || (row && kind!==row.kind)) throw Error("Unexpected evidence kind");
        trace.push({step:"read",id,kind,result:row?"observed":"missing"});
        return row ? row.data : null;
      },
      note(detail){trace.push({step:"branch",detail});}
    });
    return {...result,agent:agent.id,title:agent.title,trace};
  });
  return {packet,reports};
}

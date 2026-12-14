// Two read-only investigators for controlled, synthetic integration tests.
// A matching trace is scoped to a build, exercise, location or cycle and retry.
const token = v => typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(v);
const natural = v => Number.isSafeInteger(v) && v >= 0;
const has = (row, fields) => fields.every(k => token(row[k]));
const matches = (row, target, fields) => row && fields.every(k => row[k] === target[k]);
const unique = a => new Set(a).size === a.length;

function review(session, name) {
  const findings = [];
  return {
    add(status, title, detail, refs) { findings.push({status, title, detail, refs}); },
    end() {
      const count = state => findings.filter(f => f.status === state).length;
      return {
        summary: name + " · " + count("verified") + " verified, " + count("gap") +
          " unresolved, " + count("contradicted") + " contradicted. Scope is limited to this test.",
        findings
      };
    }
  };
}

function loadScope(s, report, kind, keys, links) {
  const scope = s.read(s.root, kind);
  if (!scope || !has(scope, [...keys, ...links]) || !unique(links.map(k => scope[k]))) {
    report.add("gap", "Test scope unavailable", "Supply the target identifiers and distinct evidence links.", scope ? [s.root] : []);
    return null;
  }
  return scope;
}

function stockRun(s) {
  const out = review(s, "Inventory replay");
  const fields = ["build","test","sku","location","event"];
  const root = loadScope(s, out, "inventory-test", fields, ["fileRef","apiRef","balanceRef"]);
  if (!root) return out.end();
  const refs = [s.root];
  if (!natural(root.before) || !natural(root.delta) || !root.delta ||
      !natural(root.before + root.delta) || root.isolated !== true || root.mode !== "increment") {
    out.add("gap","Quantity contract unclear","Specify an isolated test with a known opening balance and one positive increment. A replacement snapshot needs a different check.", refs);
    return out.end();
  }
  s.note("Compare business event IDs across transports. Delivery IDs must differ.");
  const file = s.read(root.fileRef, "stock-delivery");
  const api = s.read(root.apiRef, "stock-delivery");
  if (file) refs.push(root.fileRef);
  if (api) refs.push(root.apiRef);
  const valid = (r,channel) => matches(r, root, fields) && r.channel === channel &&
    r.mode === root.mode && r.delta === root.delta && token(r.delivery) && r.accepted === true;
  if (!valid(file,"file") || !valid(api,"api") || file.delivery === api.delivery) {
    out.add("gap","Replay unconfirmed","Match two accepted deliveries of one increment to this build, test, SKU, location and event. Check the original supplier IDs before comparing counts.",refs);
    return out.end();
  }
  out.add("verified","One stock event, two deliveries",
    "File and API each carried " + root.event + " for " + root.sku + " at " + root.location +
    ". The agreed increment is " + root.delta + " once.", [...refs]);
  s.note("Inspect the settled storefront balance only after verifying both deliveries.");
  const b = s.read(root.balanceRef, "stock-balance");
  if (b) refs.push(root.balanceRef);
  if (!matches(b,root,fields) || b.settled !== true || !natural(b.sellable) ||
      b.otherMovements !== 0 || !Array.isArray(b.after) || b.after.length !== 2 ||
      ![file.delivery,api.delivery].every(id => b.after.includes(id))) {
    out.add("gap","Closing balance unproven","Get the settled sellable quantity after both deliveries, with no other movements in this isolated test.", refs);
    return out.end();
  }
  const expected = root.before + root.delta;
  const diff = b.sellable - expected;
  out.add(diff ? "contradicted" : "verified", diff ? "Sellable quantity differs" : "Sellable quantity matches",
    "Opening " + root.before + " + " + root.delta + " once = " + expected + " expected. Storefront reports " +
    b.sellable + "." + (diff ? " The difference is " + Math.abs(diff) + (diff > 0 ? " over" : " under") +
    " the expected count. Confirm the ledger before attributing a cause." : " Other sizes and locations remain outside this test."), refs);
  return out.end();
}

function renewalRun(s) {
  const out = review(s, "Renewal retry");
  const fields = ["build","test","subscription","cycle","key"];
  const links = ["attemptRef","ordersRef","capturesRef","warehouseRef"];
  const root = loadScope(s, out, "renewal-test", fields, links);
  if (!root) return out.end();
  if (root.contract !== "one-paid-single-shipment" || root.isolated !== true) {
    out.add("gap","Unknown renewal contract","Confirm a paid, single-shipment test. Split orders, partial captures and free renewals need their own rules.",[s.root]);
    return out.end();
  }
  s.note("Validate that the retry reused the original logical renewal key.");
  const a = s.read(root.attemptRef,"renewal-attempts");
  const base = a ? [s.root,root.attemptRef] : [s.root];
  if (!matches(a, root, fields) || !has(a,["first","retry"]) || a.first === a.retry ||
      a.retryKey !== root.key || a.firstResult !== "timeout" || a.retryResult !== "accepted") {
    out.add("gap","Retry unconfirmed","Trace the timed-out request and its accepted retry to one renewal cycle and key before measuring side effects.", base);
    return out.end();
  }
  out.add("verified","Same renewal retried","The first response timed out. The retry used the same key for cycle " + root.cycle + ".",base);
  let order = null;
  let orderRefs = [];
  for (const [field,system,title,noun] of [
    ["ordersRef","orders","Order service","orders"],
    ["capturesRef","captures","Payment processor","captures"],
    ["warehouseRef","warehouse","Fulfillment partner","accepted shipments"]]) {
    s.note("Inspect " + system + " independently. Count business IDs once even if a callback repeats.");
    const ref = root[field];
    const r = s.read(ref,"renewal-effects");
    const refs = r ? [...base,ref] : [...base];
    if (!matches(r,root,fields) || r.system !== system || r.afterRetry !== a.retry ||
      !Array.isArray(r.entries) || r.entries.length > 100 ||
      !r.entries.every(e => e && token(e.id) && token(e.order) && (system !== "orders" || e.id === e.order))) {
      out.add("gap",title,"A matching " + system + " record for this retry and cycle is missing or inconsistent. Ask for the scoped export.",refs);
      continue;
    }
    if (system === "orders") orderRefs = [ref];
    const ids = new Map(r.entries.map(e => [e.id,e.order]));
    const conflicting = r.entries.some(e => ids.get(e.id) !== e.order);
    const count = ids.size;
    const detail = "Expected 1. Observed " + count + " distinct " + noun + " for the same renewal.";
    if (count > 1) {
      out.add("contradicted",title,detail + " Reconcile the individual records before inferring customer impact.", refs);
    } else if (conflicting || r.closed !== true) {
      out.add("gap",title,detail + (conflicting ? " One ID maps to different orders." : " The observation window is still open."),refs);
    } else if (!count) {
      out.add("contradicted",title,detail + " The supplied window is marked complete.",refs);
    } else if (system !== "orders" && !order) {
      out.add("gap",title,detail + " There is no single verified order to match it to.",[...refs,...orderRefs]);
    } else if (system !== "orders" && r.entries[0].order !== order) {
      out.add("contradicted",title,detail + " It belongs to a different order.",[...refs,...orderRefs]);
    } else {
      if (system === "orders") order = r.entries[0].order;
      out.add("verified",title,"One " + (system === "orders" ? "order" : system === "captures" ? "capture" : "accepted shipment") +
        " linked to " + order + " in the completed window.",system === "orders" ? refs : [...refs,...orderRefs]);
    }
  }
  return out.end();
}

export const inventory = Object.freeze({
  id:"inventory", title:"Inventory Replay Investigator", run:stockRun,
  requiredKinds:Object.freeze(["inventory-test","stock-delivery","stock-balance"])
});
export const renewal = Object.freeze({
  id:"renewal", title:"Renewal Retry Investigator", run:renewalRun,
  requiredKinds:Object.freeze(["renewal-test","renewal-attempts","renewal-effects"])
});

// Portable retail lab fixtures. Shared with the Hyper-Agile Testing labs.
// The public browser exercises generate records locally and never read user files.
export const runs = Object.freeze(["mismatch","partial","fixed","control"]);

export function retailPacket(name, variant, amount=8) {
  if (!runs.includes(variant) || !["inventory","renewal"].includes(name)) throw Error("Unknown exercise");
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 50) throw Error("Choose 1 to 50 units");
  const fixed=variant==="fixed", partial=variant==="partial", control=variant==="control";
  const records=[];
  const add=(id,kind,data)=>records.push({id,kind,data});
  if (name==="inventory") {
    const scope={build:fixed?"stock-43":"stock-42", test:"replay-"+variant, sku:"JACKET-NAVY-M",location:"DC-4",event:"E-318"};
    const inc={...scope,mode:"increment",delta:amount};
    add("launch","inventory-test",{...inc,isolated:true,before:4,fileRef:"feed-1",apiRef:"feed-2",balanceRef:"web-stock"});
    add("feed-1","stock-delivery",{...inc,channel:"file",delivery:"batch-5",accepted:true});
    add("feed-2","stock-delivery",{...inc,event:control?"E-319":scope.event,channel:"api",delivery:"call-7",accepted:true});
    add("web-stock","stock-balance",{...scope,after:["batch-5","call-7"],settled:!partial,otherMovements:control?1:0,
      sellable:4+(fixed?1:2)*amount});
  } else {
    const scope={build:fixed||control?"renew-18":"renew-17",test:"monthly-"+variant,subscription:"S-7",cycle:"C-12",key:"K-904"};
    add("autoship","renewal-test",{...scope,contract:"one-paid-single-shipment",isolated:true,
      attemptRef:"requests",ordersRef:"orders",capturesRef:"payments",warehouseRef:"partner"});
    add("requests","renewal-attempts",{...scope,first:"req-1",retry:"req-2",firstResult:"timeout",retryResult:"accepted",retryKey:scope.key});
    const effects=(id,system,entries)=>add(id,"renewal-effects",{...scope,system,afterRetry:"req-2",closed:true,entries});
    const orders=[{id:"O-71",order:"O-71"}], shipments=[{id:"W-21",order:"O-71"}];
    if (variant==="mismatch") {
      orders.push({id:"O-72",order:"O-72"});
      shipments.push({id:"W-22",order:"O-72"});
    }
    if (control) shipments.push({...shipments[0]});
    effects("orders","orders",orders);
    effects("payments","captures",[{id:"P-56",order:"O-71"}]);
    if (!partial) effects("partner","warehouse",shipments);
  }
  return {schema:"haq-pilot-v1",root:records[0].id,records};
}

// For built-in examples only. The CLI uses runtime.mjs for file limits and digests.
export function rehearse(name,variant,amount=8) {
  const packet=retailPacket(name,variant,amount);
  const investigator=name==="inventory"?inventory:renewal;
  const trace=[], rows=new Map(packet.records.map(r=>[r.id,r]));
  const result=investigator.run({
    root:packet.root,
    read(id,kind){
      const record=rows.get(id);
      if (!investigator.requiredKinds.includes(kind) || (record && record.kind!==kind)) throw Error("Invalid evidence type");
      trace.push({step:"read",id,kind,result:record?"observed":"missing"});
      return record ? record.data : null;
    },
    note(detail){trace.push({step:"branch",detail});}
  });
  const status=result.findings.map(f=>f.status);
  const disposition=status.includes("contradicted")?"contradicted":status.includes("gap")?"incomplete":"evidence-found";
  return {...result,disposition,packet,trace};
}

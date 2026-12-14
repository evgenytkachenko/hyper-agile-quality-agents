// Read-only checks for small, isolated engineering exercises.
// Portable between the CLI and the Incident Casebook. No external calls.
const id = value => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(value);
const count = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => count(n) && n > 0;
const ids = list => Array.isArray(list) && list.length > 0 && list.every(id) && new Set(list).size === list.length;
const matches = (a, b, keys) => a && keys.every(k => a[k] === b[k]);

function investigator(key, title, kinds, inspect) {
  return Object.freeze({
    id:key, title, requiredKinds:Object.freeze(kinds),
    run(session) {
      const findings = [];
      const add = (status, title, detail, refs) => findings.push({status, title, detail, refs});
      const check = (ok, title, detail, refs) => add(ok ? "verified" : "contradicted", title, detail, refs);
      const gap = (title, detail, refs) => add("gap", title, detail, refs);
      const plan = session.read(session.root, kinds[0]);
      if (!plan || !id(plan.build) || !id(plan.test) || plan.isolated !== true) {
        gap("Test scope missing", "Identify the build and isolated exercise before comparing outcomes.", plan ? [session.root] : []);
      } else {
        inspect(session, plan, check, gap);
      }
      const n = status => findings.filter(f => f.status === status).length;
      return {
        findings,
        summary:n("verified") + " verified, " + n("contradicted") + " contradicted, " +
          n("gap") + " unresolved. Applies only to the named exercise."
      };
    }
  });
}

export const activation = investigator("activation", "Canary Activation Investigator",
  ["pilot-plan", "policy-window", "path-counts"], (s, p, check, gap) => {
    const root = [s.root];
    if (![p.policy, p.cohort, p.path, p.windowRef].every(id) || !positive(p.minimum) ||
        !count(p.start) || !count(p.expand) || p.expand <= p.start) {
      return gap("Pilot plan unclear", "Define the policy, cohort, code path, minimum executions and pilot interval.", root);
    }
    s.note("Locate the policy activation inside the pilot before using any request totals.");
    const w = s.read(p.windowRef, "policy-window");
    const refs = w ? [...root, p.windowRef] : root;
    if (!matches(w, p, ["test","build","policy","cohort"]) || !count(w.activeAt) ||
        w.activeAt < p.start || !id(w.countsRef)) {
      return gap("Activation unproven", "Match the exact build, policy and cohort to an activation at or after pilot start.", refs);
    }
    if (w.activeAt >= p.expand) {
      return check(false, "Too late to observe", "This policy first became active at or after expansion. Exercise it in the pilot first.", refs);
    }
    s.note("Count only executions of the target path while this policy was active, before expansion.");
    const r = s.read(w.countsRef, "path-counts");
    if (r) refs.push(w.countsRef);
    if (!matches(r, p, ["test","build","policy","cohort","path"]) || r.from !== w.activeAt ||
        r.until !== p.expand || r.complete !== true || ![r.requests,r.hits,r.errors].every(count) ||
        r.hits > r.requests || r.errors > r.hits) {
      return gap("Path count unproven", "Get complete request, path and error counts for this policy from activation up to expansion.", refs);
    }
    check(r.hits >= p.minimum, "Canary coverage",
      "Of " + r.requests.toLocaleString("en-US") + " requests, " + r.hits + " exercised the " + p.path + " path. The team required at least " + p.minimum + ".", refs);
    if (r.hits > 0) check(r.errors === 0, "Path errors",
      r.errors + " of " + r.hits + " executions failed. This exercise permits zero failures.", refs);
  });

export const refresh = investigator("refresh", "Configuration Refresh Investigator",
  ["refresh-plan", "reader-observation"], (s, p, check, gap) => {
    const refs = [s.root];
    if (!id(p.reader) || !positive(p.limit) || !count(p.limit + 1) || !ids(p.sequence) ||
        p.sequence.length !== 3 || !ids(p.versions) || p.versions.length !== 3) {
      return gap("Boundary plan unclear", "Name one reader, a positive entry limit and three distinct records and versions.", refs);
    }
    const sizes = [p.limit, p.limit + 1, p.limit];
    const actions = ["applied","rejected","applied"];
    const names = ["At the limit", "One entry over", "Next valid refresh"];
    let previous = -1;
    s.note("Inspect the same reader at the limit, one above it and back at the limit. Check the active version each time.");
    for (const [i, ref] of p.sequence.entries()) {
      const row = s.read(ref, "reader-observation");
      if (row) refs.push(ref);
      if (!matches(row, p, ["test","build","reader"]) || row.version !== p.versions[i] ||
          row.entries !== sizes[i] || !count(row.at) || row.at <= previous ||
          !count(row.restarts) || !id(row.active) || !["applied","rejected","crashed"].includes(row.action)) {
        return gap(names[i], "Get the ordered observation for this reader and file, including restarts, outcome and active version.", [...refs]);
      }
      previous = row.at;
      const active = p.versions[i === 1 ? 0 : i];
      const ok = row.action === actions[i] && row.active === active && row.restarts === 0;
      check(ok, names[i], row.version + " had " + row.entries + " entries. Observed " + row.action +
        ", " + row.active + " active, " + row.restarts + (row.restarts === 1 ? " restart." : " restarts.") +
        " Expected " + actions[i] + ", " + active + " active and no restart.", [...refs]);
      if (!ok && i < 2) s.note("Keep the failed observation even if the next valid refresh succeeds.");
    }
  });

export const backlog = investigator("backlog", "Backlog Reconciliation Investigator",
  ["drain-plan", "accepted-jobs", "job-outcome"], (s, p, check, gap) => {
    const refs = [s.root];
    if (!id(p.queue) || !id(p.manifestRef) || !count(p.resume) || !positive(p.allowance) ||
        !count(p.resume + p.allowance)) {
      return gap("Recovery window unclear", "Identify the queue, accepted jobs, resumption time and deadline in seconds.", refs);
    }
    s.note("Identify the jobs waiting at resumption. An empty queue alone says nothing about delivery.");
    const manifest = s.read(p.manifestRef, "accepted-jobs");
    if (manifest) refs.push(p.manifestRef);
    const fields = ["test","build","queue","resume"];
    const jobs = manifest?.jobs;
    if (!matches(manifest, p, fields) || manifest.complete !== true || !Array.isArray(jobs) || jobs.length > 25 ||
        !ids(jobs.map(j => j?.job)) || !ids(jobs.map(j => j?.outcomeRef)) ||
        !jobs.every(j => count(j.accepted) && j.accepted < p.resume)) {
      return gap("Waiting jobs unproven", "Use a complete snapshot of 1 to 25 distinct waiting jobs, each accepted before resumption.", refs);
    }
    const deadline = p.resume + p.allowance;
    for (const job of jobs) {
      const r = s.read(job.outcomeRef, "job-outcome");
      const links = r ? [...refs, job.outcomeRef] : [...refs];
      const label = "Job " + job.job;
      if (!matches(r, p, fields) || r.job !== job.job || !count(r.at) || r.at < p.resume ||
          !["received","expired","pending"].includes(r.state)) {
        gap(label, "Find a matching receiver receipt, terminal expiry or pending observation for this job.", links);
      } else if (r.state === "pending" && r.at < deadline) {
        gap(label, "Still waiting at +" + (r.at - p.resume) + "s. The " + p.allowance + "s deadline had not passed.", links);
      } else {
        const delta = r.at - p.resume;
        check(r.state === "received" && delta <= p.allowance, label,
          "Accepted " + (p.resume - job.accepted) + "s before resumption. Recorded as " + r.state +
          " at +" + delta + "s. Delivery was due by +" + p.allowance + "s.", links);
      }
    }
  });

export const caseAgents = Object.freeze([activation, refresh, backlog]);
export const variants = Object.freeze(["mismatch","partial","fixed","control"]);

export function casePacket(name, variant) {
  if (!variants.includes(variant) || !caseAgents.some(a => a.id === name)) throw Error("Unknown case");
  const partial = variant === "partial", control = variant === "control", fixed = variant === "fixed";
  const records = [];
  const add = (id,kind,data) => records.push({id,kind,data});
  const base = {test:name + "-" + variant, build:fixed ? "build-18" : "build-17"};
  if (name === "activation") {
    const scope = {...base,policy:"rules-8",cohort:"pilot",path:"blank-field"};
    add("plan","pilot-plan",{...scope,isolated:true,start:0,expand:600,minimum:10,windowRef:"activation"});
    add("activation","policy-window",{...scope,activeAt:control ? 600 : 60,countsRef:"counts"});
    if (!partial && !control) add("counts","path-counts",{...scope,from:60,until:600,complete:true,
      requests:20000,hits:fixed ? 40 : 0,errors:0});
  } else if (name === "refresh") {
    const scope = {...base,reader:"reader-2"};
    const sequence = ["first","oversize","last"], versions = ["v1","v2","v3"];
    add("plan","refresh-plan",{...scope,isolated:true,limit:64,sequence,versions});
    sequence.forEach((ref,i) => {
      if (i === 1 && partial) return;
      const over = i === 1;
      add(ref,"reader-observation",{...scope,at:i * 60,entries:over ? 65 : 64,version:versions[i],
        action:over ? (control ? "applied" : "rejected") : "applied",
        active:over && !control ? "v1" : versions[i],restarts:over && variant === "mismatch" ? 1 : 0});
    });
  } else {
    const scope = {...base,queue:"dispatch",resume:300};
    add("plan","drain-plan",{...scope,isolated:true,allowance:60,manifestRef:"waiting"});
    const jobs = ["A","B","C"].map((job,i) => ({job,accepted:20 + i*100,outcomeRef:"receipt-" + job}));
    add("waiting","accepted-jobs",{...scope,complete:true,jobs});
    jobs.forEach(({job,outcomeRef},i) => {
      if (i === 0 && partial) return;
      const expired = i === 0 && variant === "mismatch";
      add(outcomeRef,"job-outcome",{...scope,job,state:expired ? "expired" : "received",
        at:scope.resume + (i ? i * 10 : control ? 61 : expired ? 5 : 60)});
    });
  }
  return {schema:"haq-pilot-v1",root:"plan",records};
}

// Only built-in synthetic data may enter this browser adapter. Local file
// reviews use runtime.mjs, which enforces budgets and supplies SHA-256 digests.
export function inspectCase(name, variant) {
  const packet = casePacket(name,variant);
  const agent = caseAgents.find(a => a.id === name);
  const trace = [];
  const report = agent.run({
    root:packet.root,
    read(id,kind) {
      const row = packet.records.find(r => r.id === id);
      if (!agent.requiredKinds.includes(kind) || (row && row.kind !== kind)) throw Error("Wrong record kind");
      trace.push({step:"read",id,kind,result:row ? "observed" : "missing"});
      return row ? row.data : null;
    },
    note(detail) { trace.push({step:"branch",detail}); }
  });
  const states = report.findings.map(f => f.status);
  const disposition = states.includes("contradicted") ? "contradicted" : states.includes("gap") ? "incomplete" : "evidence-found";
  return {...report,packet,trace,disposition,title:agent.title};
}

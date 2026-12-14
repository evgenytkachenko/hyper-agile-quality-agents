const requiredKinds = Object.freeze(["ci-change", "ci-run", "ci-result"]);
const outcomes = new Set(["pass", "fail", "skipped", "cancelled", "pending"]);
const keyFor = (workflow, name) => JSON.stringify([workflow, name]);
const labelFor = (workflow, name) => `${workflow} / ${name}`;
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const distinct = (values) => [...new Set(values)];

function requireRefs(value, label) {
  if (!Array.isArray(value) || !value.every(isText)) throw new Error(`Invalid CI evidence references: ${label}.`);
  return distinct(value);
}

function requireText(data, fields, label) {
  if (!data || !fields.every((field) => isText(data[field]))) {
    throw new Error(`Malformed CI record: ${label}.`);
  }
}

function run(session) {
  const { root } = session;
  const change = session.read(root, "ci-change");
  if (change === null) return {
    summary:"The target change record was not supplied.",
    findings:[{status:"gap",title:"Target change missing",
      detail:"Supply the change record with the revision, scope and required checks before evaluating the CI runs.",refs:[]}]
  };
  requireText(change, ["revision", "scope"], root);
  if (!Array.isArray(change.checks) || !change.checks.length) throw new Error("At least one required CI check is needed.");
  const required = new Map();
  for (const item of change.checks) {
    requireText(item, ["workflow", "name"], root);
    const key = keyFor(item.workflow, item.name);
    if (required.has(key)) throw new Error("Duplicate required CI check.");
    required.set(key, {...item, attempts:[], observed:[]});
  }

  const runRefs = requireRefs(change.runRefs, root);
  const workflows = new Set(change.checks.map(({workflow}) => workflow));
  const findings = [];
  const historical = new Map();

  for (const runId of runRefs) {
    const attempt = session.read(runId, "ci-run");
    if (attempt === null) {
      session.note(`Run ${runId} is listed but was not supplied.`);
      findings.push({status:"gap",title:"Listed run not supplied",detail:`The change lists ${runId}, but there is no corresponding run record in this packet.`,refs:[root]});
      continue;
    }
    requireText(attempt, ["revision", "scope", "workflow", "conclusion"], runId);
    if (attempt.revision !== change.revision || attempt.scope !== change.scope || !workflows.has(attempt.workflow)) {
      const why = attempt.revision !== change.revision ? "different revision" : attempt.scope !== change.scope ? "different scope" : "non-required workflow";
      session.note(`Excluded ${runId} from verification: ${why}. Its check artifacts were not opened.`);
      if (attempt.revision !== change.revision && attempt.scope === change.scope && workflows.has(attempt.workflow)) {
        const rows = historical.get(attempt.workflow) ?? [];
        rows.push({runId, revision:attempt.revision});
        historical.set(attempt.workflow, rows);
      }
      continue;
    }

    const checks = [...required.values()].filter(({workflow}) => workflow === attempt.workflow);
    checks.forEach((check) => check.attempts.push(runId));
    session.note(`Run ${runId} matches the target. Inspect individual check artifacts rather than relying on its ${attempt.conclusion} conclusion.`);

    for (const ref of requireRefs(attempt.resultRefs, runId)) {
      const item = session.read(ref, "ci-result");
      if (item === null) {
        session.note(`Artifact ${ref} was not supplied; absence does not prove a failed check.`);
        findings.push({status:"gap",title:"Listed check artifact not supplied",detail:`Run ${runId} lists ${ref}, but the packet does not include it.`,refs:[runId]});
        continue;
      }
      requireText(item, ["runId","scope","revision","workflow","check","outcome"], ref);
      if (item.runId !== runId || item.scope !== change.scope || item.revision !== change.revision || item.workflow !== attempt.workflow) {
        session.note(`Excluded ${ref}: its run or target metadata conflicts with the record that cites it.`);
        findings.push({status:"gap",title:"Check artifact provenance does not match",detail:`Artifact ${ref} does not match its linked run and target. Its outcome cannot verify this change.`,refs:[root,runId,ref]});
        continue;
      }
      const check = required.get(keyFor(item.workflow,item.check));
      if (!check) { session.note(`Excluded ${ref}: it is not a required check for this change.`); continue; }
      if (!outcomes.has(item.outcome)) throw new Error(`Unknown CI check outcome in ${ref}.`);
      check.observed.push({runId,ref,outcome:item.outcome,conclusion:attempt.conclusion});
    }
  }

  const counts = {verified:0,gap:0,contradicted:0};
  for (const check of required.values()) {
    const label = labelFor(check.workflow,check.name);
    const failed = check.observed.filter(({outcome}) => outcome === "fail");
    const passed = check.observed.filter(({outcome}) => outcome === "pass");
    const refs = distinct([root, ...check.attempts, ...check.observed.map(({ref})=>ref)]);
    let status, detail;
    if (failed.length) {
      status = "contradicted";
      const green = failed.filter(({conclusion}) => conclusion === "success" || conclusion === "pass").map(({runId})=>runId);
      detail = `Matching failure evidence: ${failed.map(({ref})=>ref).join(", ")}.`;
      if (green.length) detail += ` The overall success of ${distinct(green).join(", ")} does not clear those failures.`;
      if (passed.length) detail += " The packet also contains matching pass evidence; it does not establish which attempt supersedes the failure.";
    } else if (passed.length) {
      status = "verified";
      detail = `A recorded pass matches the target revision, scope, workflow, and check: ${passed.map(({ref})=>ref).join(", ")}.`;
      const nonPass = distinct(check.observed.filter(({outcome})=>outcome !== "pass").map(({outcome})=>outcome));
      if (nonPass.length) detail += ` Other matching attempts reported ${nonPass.join(", ")}; these do not count as passes.`;
    } else {
      status = "gap";
      const other = distinct(check.observed.map(({outcome})=>outcome));
      detail = other.length ? `Matching check artifacts reported ${other.join(", ")}. None recorded a pass or failure.` :
        "No matching check artifact was supplied. A missing record does not prove that the check failed or never ran.";
      const stale = historical.get(check.workflow) ?? [];
      if (stale.length) {
        detail += ` Earlier runs in this workflow are separate evidence: ${stale.map(({runId,revision})=>`${runId} (${revision})`).join(", ")}. They do not verify this revision.`;
        refs.push(...stale.map(({runId})=>runId));
      }
    }
    counts[status]++;
    findings.push({status,title:label,detail,refs});
  }

  return {
    summary:`Required CI checks for ${change.revision} in ${change.scope}: ${counts.verified} verified, ${counts.contradicted} failed, ${counts.gap} with a gap. This packet is not a release decision.`,
    findings,
  };
}

export const agent = Object.freeze({id:"ci",title:"CI Evidence Investigator",requiredKinds,run});

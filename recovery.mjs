const kinds = Object.freeze(["recovery_change", "recovery_rehearsal", "recovery_verification"]);
const changeTypes = new Set(["code-only","data-compatible","data-incompatible"]);
const isText = value => typeof value === "string" && value.trim() === value && value.length > 0;
const isSeconds = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const outcomes = new Set(["passed","failed"]);

export const agent = Object.freeze({
  id: "recovery",
  title: "Recovery Readiness Investigator",
  requiredKinds: kinds,
  run(session) {
    const findings=[];
    const entry=session.root;
    const root=session.read(entry,kinds[0]);
    const rootRefs=root ? [entry] : [];
    const add=(status,title,detail,refs=rootRefs)=>findings.push({status,title,detail,refs});
    const finish=()=>{
      const counts={verified:0,gap:0,contradicted:0};
      for (const finding of findings) counts[finding.status]++;
      return {
        summary:`Recovery evidence: ${counts.verified} verified, ${counts.gap} ${counts.gap===1?"gap":"gaps"}, ${counts.contradicted} contradicted. Advisory only; this does not authorize a deployment or recovery action.`,
        findings,
      };
    };
    if (!root) {
      add("gap","No change record","Cannot establish the service, release artifacts, and recovery scope.");
      return finish();
    }
    if (!isText(root.service)||!isText(root.candidate)||!isText(root.rollbackTarget)||root.rollbackTarget===root.candidate) {
      add("gap","Incomplete change scope","A service, candidate artifact, and distinct previous artifact are required to identify the rehearsal.");
      return finish();
    }
    if (!changeTypes.has(root.changeType)) {
      add("gap","Recovery path not established","The data and schema compatibility of this change is unknown. Evidence of a code rollback cannot settle what happens to data.");
      return finish();
    }
    const needsAlternate=root.changeType==="data-incompatible";
    if (needsAlternate && (!isText(root.recoveryTarget)||root.recoveryTarget===root.candidate)) {
      add("gap","Missing recovery target","A data-incompatible change needs an explicit restore or roll-forward target, distinct from the candidate.");
      return finish();
    }
    const target=needsAlternate ? root.recoveryTarget : root.rollbackTarget;
    const modes=needsAlternate ? new Set(["restore","roll-forward"]) : new Set(["rollback"]);
    session.note(needsAlternate
      ? "The change was declared data-incompatible. Seek evidence for recovery beyond a code rollback."
      : "The change was declared suitable for code rollback. Match the rehearsal to the candidate and previous artifact.");
    if (!Array.isArray(root.rehearsalRefs)||!root.rehearsalRefs.length||!root.rehearsalRefs.every(isText)) {
      add("gap","No rehearsal references","The change record does not point to valid recovery rehearsal evidence.");
      return finish();
    }
    if (new Set(root.rehearsalRefs).size > 8) {
      add("gap","Rehearsal scope too broad","This investigator supports at most eight referenced rehearsals per change; provide the scoped evidence set without losing contradictory attempts.");
      return finish();
    }
    if (!(isSeconds(root.objectiveSeconds)&&root.objectiveSeconds>0)) {
      add("gap","Recovery time objective unspecified","An explicit positive time limit is required. A recorded duration alone does not establish whether recovery was fast enough.");
    }
    if (!isText(root.businessJourney)) {
      add("gap","Business journey unspecified","Identify the customer or operational action that should work after recovery.");
    }
    const scoped=[];
    for (const id of new Set(root.rehearsalRefs)) {
      const r=session.read(id,kinds[1]);
      if (!r) {
        add("gap","Referenced rehearsal missing",`The change references rehearsal "${id}", but it was not available. No result is inferred.`);
        continue;
      }
      const sameScope=r.service===root.service && r.candidate===root.candidate && r.target===target;
      if (!sameScope||!modes.has(r.mode)) {
        add("gap","Rehearsal outside the required recovery scope",
          needsAlternate && r.mode==="rollback"
            ? "A rollback rehearsal is recorded, but reverting application code does not demonstrate recovery from this incompatible data change."
            : "The service, artifact pair, or recovery mode does not match the declared plan.",[entry,id]);
        continue;
      }
      scoped.push({id,r});
    }
    if (!scoped.length) {
      add("gap","No matching recovery rehearsal",needsAlternate
        ? "No supplied restore or roll-forward rehearsal matched the service and declared artifacts."
        : "No supplied rollback rehearsal matched the service and exact candidate-to-previous artifact pair.");
      return finish();
    }
    for (const {id,r} of scoped) {
      session.note("Compare the matching rehearsal's execution, measured elapsed time, and business verification separately.");
      const refs=[entry,id];
      if (!outcomes.has(r.outcome)) {
        add("gap","Rehearsal outcome unknown","The matching rehearsal does not explicitly record pass or fail.",refs);
      } else if (r.outcome==="failed") {
        add("contradicted","Rehearsal reported failure","The matching procedure explicitly failed in the supplied rehearsal. A faster attempt or a later pass does not erase this recorded failure.",refs);
      } else {
        add("verified","Matching rehearsal completed","The matching procedure reported success. That is separate from proving the business journey works.",refs);
      }
      const validObjective=isSeconds(root.objectiveSeconds)&&root.objectiveSeconds>0;
      if (!isSeconds(r.measuredSeconds)) {
        add("gap","Recovery duration missing","No valid measured duration was recorded for this rehearsal.",refs);
      } else if (validObjective) {
        const comparison=`Rehearsal reported ${r.measuredSeconds} seconds against a ${root.objectiveSeconds}-second objective.`;
        if (r.measuredSeconds>root.objectiveSeconds) {
          add("contradicted","Recovery time objective exceeded",comparison,refs);
        } else if (r.outcome==="passed") {
          add("verified","Measured rehearsal within its time objective",comparison+" This number does not prove business recovery.",refs);
        } else {
          add("gap","Time to successful recovery not established",comparison+" A short attempt without a reported successful procedure does not demonstrate timely recovery.",refs);
        }
      }
      if (!isText(root.businessJourney)) continue;
      const v=isText(r.verificationRef)?session.read(r.verificationRef,kinds[2]):null;
      if (!v) {
        add("gap","Business recovery unverified",`No linked check establishes that "${root.businessJourney}" worked after this rehearsal.`,refs);
        continue;
      }
      const vRefs=[...refs,r.verificationRef];
      if (v.rehearsal!==id||v.service!==root.service||v.candidate!==root.candidate||v.target!==target||v.journey!==root.businessJourney) {
        add("gap","Business check does not match the rehearsal","The recorded check is for another rehearsal, artifact pair, service, or business journey.",vRefs);
        continue;
      }
      // Legacy packets assert ordering through their links. When timestamps
      // are supplied, reject an incomplete pair or a check before recovery.
      const timed = Object.hasOwn(r,"completedAtMs") || Object.hasOwn(v,"checkedAtMs");
      const validTime = t => Number.isSafeInteger(t) && t >= 0;
      if (timed && (!validTime(r.completedAtMs) || !validTime(v.checkedAtMs) ||
          v.checkedAtMs < r.completedAtMs)) {
        add("gap","Verification timing unproven","Supply comparable completion and check times in milliseconds. An earlier check cannot establish recovery.",vRefs);
        continue;
      }
      if (v.result==="failed") {
        add("contradicted","Business check failed",`The matching post-recovery verification reported that "${root.businessJourney}" did not work.`,vRefs);
      } else if (v.result==="passed") {
        add("verified","Business check passed in this rehearsal",`The matching post-recovery verification reported that "${root.businessJourney}" worked. This finding is limited to that check and rehearsal.`+(timed?"":" Timing relies on the supplied rehearsal link."),vRefs);
      } else {
        add("gap","Business check outcome unknown","The matching verification does not record a valid pass/fail outcome.",vRefs);
      }
    }
    return finish();
  },
});

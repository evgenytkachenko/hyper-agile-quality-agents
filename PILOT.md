# One-service shadow pilot

## Before the first run

- Choose one service with useful per-check CI evidence and a recent recovery rehearsal. Agree with the team on the exact revision identity, required check set, what evidence is allowed, and how a reviewer can verify each source record.
- Choose a reviewer and an analyst. The reviewer makes the normal release review first; the analyst runs the two investigators on an approved export and saves the output. Neither sends anything into the release pipeline.
- Include clean changes as well as skipped checks, out-of-scope runs, and failed or incomplete rehearsals. A small unrepresentative set is a demonstration, not an acceptance test.

## Demo on synthetic evidence

- Run the CI stale/skip example. Ask why a green run against a different revision doesn't confirm coverage, and why a skip alone doesn't show the product is broken.
- Run the CI failing and clean controls to show the two different dispositions.
- Run the recovery examples: fast rehearsal with no linked business check, slow rehearsal that exceeds the objective, then a complete example. Ask the reviewer to separate elapsed time from proof that the affected user operation recovered.
- Rerun a case with a very small read budget. An incomplete read cannot be presented as a clean result.

## What to record in the shadow pilot

| Field | How to capture it |
|---|---|
| Review time | Measure time to reach a documented finding; include the analyst's time preparing and verifying the export. |
| Confirmed gap the normal review missed | Count cases, not repeated observations. Require the reviewer to check the cited source. |
| Wrong or unhelpful flag | Mark false flags, unverifiable findings, and required follow-up; keep the reasons. |
| Missed important evidence | Compare the output with the reviewer’s independent notes. Missing input and incorrect interpretation are separate. |
| Follow-up | Record owner, decision, and any check the team will add. |

Compare paired results on the same changes. Continue the pilot only if the evidence is reviewable and the time or discovery gain is useful to that team. Investigate any false reassurance before extending the scope. Keep the human owner and decision process in place.

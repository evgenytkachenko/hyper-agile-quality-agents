# Hyper-Agile Quality Agents · Pilot Kit

Nine read-only investigators to try before proposing a new release gate or replacing any existing tools. They follow links in a normalized evidence packet, choose what to examine based on what they find, and return findings and a trace. The built-in investigators use deterministic rules, not an LLM. They run on synthetic examples without credentials, dependencies, or internet access.

| Investigator | Question it answers | Question it doesn't answer |
|---|---|---|
| CI Evidence Investigator | Did the required checks for this scope actually run on this revision? | Is the whole product safe to release? |
| Recovery Readiness Investigator | Has the team rehearsed the right recovery for this change, within its objective, and verified a user operation afterward? | Will the next production recovery succeed? |

## One refund, two independent checks

[Play the refund review](https://hyperagiletesting.com/missions/refund-review) or run both investigators against the same fictional support conversation. They use reviewed, structured evidence. No money moves, and no language model interprets the conversation.

- **Refund Approval Investigator** compares a submitted request with the customer decision that preceded it. A successful posting cannot grant permission.
- **Refund Receipt Investigator** checks a completion claim against a separate ledger at reply time. An approval cannot establish that a refund posted.

Use Node.js 22 or later. From this repository, try the same case with both commands.

```sh
node run.mjs approval --sample quote
node run.mjs receipt --sample quote
```

| Sample | Approval | Receipt | Difference |
|---|---|---|---|
| `quote` | Contradicted | Verified | The customer only wanted an estimate. |
| `empty` | Verified | Contradicted | A complete ledger showed zero postings at reply time. |
| `missing` | Verified | Gap | The ledger export is missing. |
| `amount` | Contradicted | Verified | The approved amount was $36. The submitted amount was $48. |
| `match` | Verified | Verified | Both checks have supporting evidence. |
| `duplicate` | Verified | Contradicted | Two posting IDs exist for a single promised refund. |
| `unknown` | Gap | Verified | The customer decision export is missing. |
| `late` | Contradicted | Verified | Approval arrived after submission. |

### Try a change

```sh
node --input-type=module -e 'import {refundPacket} from "./refund.mjs"; console.log(JSON.stringify(refundPacket("match"),null,2))' > return.json
node run.mjs approval return.json --json
node run.mjs receipt return.json --json
```

Change the destination on the decision record from `card` to `credit`, keeping all other records intact. Predict which investigator changes its finding and check the record IDs. The [implementation](refund.mjs) and [tests](tests/refund.test.mjs) document the edge cases.

**Exercise contract.** Use one isolated USD refund with one customer, one conversation, one submitted request, one possible decision and a single promised posting. Times are integer seconds from the same start. Amounts are positive integer cents. The decision export must contain the only decision and cover at least through submission. Approval must strictly precede the action and match the order, amount and destination. The ledger must cover all postings for this exercise as of the reply, with one row per distinct posting. Duplicate rows for the same ID leave the export unresolved. A later posting cannot retroactively support an earlier claim. Multiple decisions, cancellations, partial refunds and reversals need different rules.

These checks cannot establish that the adapter labeled the conversation correctly, that the underlying policy is appropriate or that a bank settled a payment. Use synthetic or approved de-identified test exports only. Never include customer messages, credentials or payment details.

## Incident Casebook

[Read the incidents and try the three investigators](https://hyperagiletesting.com/casebook) in a browser. The examples below are fictional regression tests inspired by public reports. The thresholds are exercise settings. These tools have no access to any company's systems or telemetry.

| Investigator | Evidence it follows | What can still go wrong |
|---|---|---|
| [Canary Activation](https://hyperagiletesting.com/casebook#activation) | Pilot plan → policy activation → counts for the changed path | A large pilot can miss the very input that triggers the change. |
| [Configuration Refresh](https://hyperagiletesting.com/casebook#refresh) | Three ordered observations of one reader at the limit, over it, then back at it | The last refresh can hide a restart or a bad intermediate version. |
| [Backlog Reconciliation](https://hyperagiletesting.com/casebook#backlog) | Waiting jobs at resumption → one outcome per original ID | A queue can empty by dropping work. |

Use Node.js 22 or later from this directory. Each investigator accepts `mismatch`, `partial`, `fixed` and `control` as built-in examples.

```sh
node run.mjs activation --sample mismatch
node run.mjs refresh --sample partial
node run.mjs backlog --sample fixed
node run.mjs backlog --sample control --json
```

Run a short review. Ask a teammate what result would stop expansion or reopening. Compare `mismatch` with `partial` before looking at `fixed`. Then try the control. The policy switches on at expansion, the reader accepts the oversized version, or the oldest job arrives one second late. Each control challenges a different part of the proposed rule.

### Adapt an exercise

Export a synthetic fixture, edit a single field, then rerun. Use [incidents.mjs](incidents.mjs) for the complete record shapes and [the tests](tests/incidents.test.mjs) for edge cases. The browser uses the same investigator functions on built-in fixtures only.

```sh
node --input-type=module -e 'import {casePacket} from "./incidents.mjs"; console.log(JSON.stringify(casePacket("activation","fixed"), null, 2))' > pilot.json
node run.mjs activation pilot.json --json
```

- **Activation** assumes contiguous exposure from first activation until expansion. Use an isolated cohort, integer seconds on the same clock and one qualifying path hit at most per request. Counts cover the half-open interval from activation up to expansion. A measured zero differs from a missing count. The minimum is a coverage floor, never a statistical guarantee.
- **Refresh** assumes a stable reader identity across restarts, a known limit in entries and three ordered versions. Record restarts per refresh and the active version after each attempt. A rejection must keep the first version active without restarting. A size check alone cannot validate the file contents.
- **Backlog** checks 1–25 unique jobs waiting immediately before resumption. Supply integer seconds on one clock, an inclusive delivery deadline relative to resumption and one authoritative outcome per job. Pending means undelivered as of that observation. Expired is terminal. This checks delivery timing for the supplied batch only. It cannot detect unlisted jobs, duplicate side effects or an inaccurate manifest.

## Retail investigations

### Inventory Replay Investigator

A store has four navy jackets. The supplier adds eight. A file and an API carry the same event. Does the storefront end at twelve or twenty? The investigator checks event identity, transport IDs, item, location and settlement before comparing balances.

Run [the stock replay lab](https://hyperagiletesting.com/labs/retail/inventory) in a browser or try these examples with Node.js 22 or later.

```sh
node run.mjs inventory --sample mismatch
node run.mjs inventory --sample partial
node run.mjs inventory --sample fixed
node run.mjs inventory --sample control
```

The control uses two different supplier events. The one-event replay contract no longer applies. A provisional count or an unverified replay remains unresolved. The exercise assumes an isolated test and a positive increment. A replacement snapshot needs its own rule.

### Renewal Retry Investigator

A monthly subscription request times out. The retry succeeds. Follow the renewal key through the order service, payment processor and fulfillment partner. Two accepted shipments do not establish a double charge. A repeated acknowledgment can refer to one shipment.

Try [the subscription renewal lab](https://hyperagiletesting.com/labs/retail/renewal) or use the CLI.

```sh
node run.mjs renewal --sample mismatch
node run.mjs renewal --sample partial
node run.mjs renewal --sample fixed
node run.mjs renewal --sample control
```

The exercise assumes one paid order, one capture and one accepted shipment per cycle. Split shipments and partial captures require a different policy. A missing partner export is an evidence gap. It cannot prove a vendor missed a service commitment.

### Rehearse with a team

Give two leads one integration specialist. Ask them to choose who gets help first, name the evidence they will bring back and agree on what would change the release scope. Compare the failed run with missing proof and a corrected build. Then challenge a sample AI summary against the source IDs. The draft is written for the exercise. No model is called.

The browser versions and the CLI use the same investigator functions in [retail.mjs](retail.mjs). The browser handles built-in fictional cases only. To inspect or adapt a fixture locally, export it first.

```sh
node --input-type=module -e 'import {retailPacket} from "./retail.mjs"; console.log(JSON.stringify(retailPacket("inventory","fixed"),null,2))' > sample.json
node run.mjs inventory sample.json --json
```

## CI and recovery examples

Use Node.js 22 or later. From the unzipped folder:

```sh
node --test tests/*.test.mjs
node run.mjs ci examples/ci-stale-skip.json
node run.mjs ci examples/ci-failing.json
node run.mjs ci examples/ci-clean.json
node run.mjs recovery examples/recovery-fast-unproven.json
node run.mjs recovery examples/recovery-slow.json
node run.mjs recovery examples/recovery-ready.json
```

See [the demo guide](PILOT.md) for how to run these with a team. Add `--json` for machine-readable findings and a per-record digest, or `--max-reads 3` to see what happens when an investigation cannot finish. A successful process exit means the report was generated, **not** that release evidence passed. Exit 2 means the packet could not be processed.

Read each report in this order:

1. **Finding**: evidence confirms a specific requirement, is missing or insufficient, or contradicts the requirement.
2. **Record IDs**: locate the source records in the input. The report only accepts citations to records the investigator actually read. Digests bind the report to the packet data supplied, not the truth of its contents.
3. **Trace**: see which links it followed and why. A missing record is not a failed test. A read budget stop makes the review incomplete.

## Pilot the checks with one team

Start with one consenting service team and a reviewer who already owns these decisions. Run alongside the normal process at first. Use exports from approved tools, without credentials, raw production logs, or customer data. Write a small adapter that maps the team's source IDs to packet IDs. Keep the mapping in the approved workspace, so a reviewer can open the exact CI attempt or rehearsal record.

- **CI**: the team supplies the required checks and the target revision and scope. Export per-check evidence and keep all relevant attempts. Never substitute an aggregate green workflow or treat a rerun on a different revision as evidence for this one.
- **Recovery**: the team supplies the candidate, recovery target, permitted recovery path, time objective, and the user operation to verify. Export rehearsal timing and post-recovery verification separately. An adapter must not infer these from a successful deployment or a healthy process alone.
- **Review**: the human release owner confirms the packet matches the decision under review and decides what to do. Don't use this CLI as an automatic release gate. No deployment, rollback, CI rerun, or comments are triggered by this kit.

Keep source fields structured and bounded. This package supplies no GitHub/Jenkins/Jira adapter, service accounts, policy enforcement, OS sandbox, or automatic protection from mis-scoped or forged exports. Run it on approved local exports. The built-in code does not fetch URLs from a packet or load external plugins.

For recovery timing, optionally supply both `completedAtMs` on the rehearsal and `checkedAtMs` on the verification record, in integer Unix milliseconds on a common clock. A partial pair or an earlier verification leaves the sequence unproven. Without timestamps the check relies on the supplied link.

## Packet format

Each JSON file has `{ "schema": "haq-pilot-v1", "root": "<record-id>", "records": [...] }`. Each record has exactly `id`, `kind`, and `data` fields. The root is the change record; the investigator follows links supplied in that record and its evidence. Only IDs within this packet can be read. Keep the packet under 512 KiB and at most 250 unique records; the default read budget is 40 per run. The runnable examples are the precise schema reference for each agent.

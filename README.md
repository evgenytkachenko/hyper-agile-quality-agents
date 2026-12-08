# Hyper-Agile Quality Agents · Pilot Kit

Two read-only investigators to try before proposing a new release gate or replacing any existing tools. They follow links in a normalized evidence packet, choose what to examine based on what they find, and return findings and a trace. The built-in investigators use deterministic rules, not an LLM. They run on synthetic examples without credentials, dependencies, or internet access.

| Investigator | Question it answers | Question it doesn't answer |
|---|---|---|
| CI Evidence Investigator | Did the required checks for this scope actually run on this revision? | Is the whole product safe to release? |
| Recovery Readiness Investigator | Has the team rehearsed the right recovery for this change, within its objective, and verified a user operation afterward? | Will the next production recovery succeed? |

## Try it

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

## How to take this to a new job

Start with one consenting service team and a reviewer who already owns these decisions. Run alongside the normal process at first. Use exports from approved tools, without credentials, raw production logs, or customer data. Write a small adapter that maps the team's source IDs to packet IDs. Keep the mapping in the approved workspace, so a reviewer can open the exact CI attempt or rehearsal record.

- **CI**: the team supplies the required checks and the target revision and scope. Export per-check evidence and keep all relevant attempts. Never substitute an aggregate green workflow or treat a rerun on a different revision as evidence for this one.
- **Recovery**: the team supplies the candidate, recovery target, permitted recovery path, time objective, and the user operation to verify. Export rehearsal timing and post-recovery verification separately. An adapter must not infer these from a successful deployment or a healthy process alone.
- **Review**: the human release owner confirms the packet matches the decision under review and decides what to do. Don't use this CLI as an automatic release gate. No deployment, rollback, CI rerun, or comments are triggered by this kit.

Keep source fields structured and bounded. This package supplies no GitHub/Jenkins/Jira adapter, service accounts, policy enforcement, OS sandbox, or automatic protection from mis-scoped or forged exports. Run it on approved local exports. The built-in code does not fetch URLs from a packet or load external plugins.

## Packet format

Each JSON file has `{ "schema": "haq-pilot-v1", "root": "<record-id>", "records": [...] }`. Each record has exactly `id`, `kind`, and `data` fields. The root is the change record; the investigator follows links supplied in that record and its evidence. Only IDs within this packet can be read. Keep the packet under 512 KiB and at most 250 unique records; the default read budget is 40 per run. The runnable examples are the precise schema reference for each agent.

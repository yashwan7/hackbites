# TRIARCH team handoff

> Release context: REsq-mesh emergency coordination is the main product. Read [INTEGRATION.md](INTEGRATION.md) for current ownership, branch inclusion and runtime boundaries. Older scenario-specific text below is supporting history.

One hospital room, one local incident record. Ward staff need to see what happened, who still needs to act and whether the data is current. Facilities staff can compare energy on the model fan circuit. Keep every sensor in the inventory. Keep the overview small.

## Original assignments and review prompts

The integrated implementation now covers these interfaces. Use the prompts to review incoming contributions against the current branch and fill remaining gaps. Check commit history before repeating any task.

Each link is a complete assignment. Copy the entire file into the named tool with access to its own checkout. All three branches start at the hospital checkpoint on `codex/hospital-operations`. Work can begin in parallel.

| Person | Copy this prompt | Branch | Definition of done |
|---|---|---|---|
| Claude Pro | [Gateway heartbeat](prompts/claude.md) | `claude/continuity` | The local API distinguishes an absent, progressing and stale NXP heartbeat. |
| Hydrogen 4.0 · person 1 | [Hospital console](prompts/hydrogen-console.md) | `hydrogen/console` | The console handles missing sensors, lost connectivity and keyboard use while keeping SOS accessible. |
| Hydrogen 4.0 · person 2 | [Energy evidence](prompts/hydrogen-energy.md) | `hydrogen/energy` | Every reported difference can be recomputed from two identified measurements and their actual coverage. |

Use separate clones, even on one laptop. A chat-only tool may need the selected branch uploaded as source files. If it cannot edit Git, request a unified patch and test instructions, apply in that person's clone and run the checks there. Never upload databases, private keys, credentials or real patient information.

## Shared interface for this milestone

The current gateway already serves `GET /api/station` and the incident history and report APIs. See [architecture](ARCHITECTURE.md). Preserve existing names, units, nullability, source separation and report version 1. The shared contracts below are implemented in the integration branch. The console tolerates an older gateway without the optional fields.

### NXP status

Claude supplies `GET /api/continuity`. The console consumes it only in device mode. A successful response always uses HTTP 200, including the following unconfigured case.

```json
{
  "schema_version": 1,
  "source": "hardware",
  "status": "unavailable",
  "sequence": null,
  "last_seen_at": null,
  "stale_after_s": null
}
```

- Status is `unavailable` before confirmed progress, `reporting` while advancing within the timeout and `stale` after silence, a disconnect or a monitor restart with history. A stale record keeps its last confirmed sample. Require renewed progress to recover.
- Sequence is an unsigned 32-bit integer. Zero is valid. Last seen is the gateway receipt time of confirmed progress in UTC `YYYY-MM-DDTHH:MM:SSZ`. Both fields are null without history. Timeout is the configured positive number of seconds, null when unconfigured. Document the timeout choice against the approximately one-second firmware cadence.
- This reports the sender's progress only. It says nothing about internet, sensor health, clinical safety or failover. A missing endpoint must leave the other views working.

### Energy evidence

Hydrogen 2 extends `station.energy` additively. Preserve signed `comparison_wh`. Add nullable `elapsed_s` and `coverage_fraction` to each run and an object `comparison` with `status`, `baseline_id`, `optimized_id`. IDs are integers or null when unavailable. Status is one of `no_pair`, `in_progress`, `insufficient_data`, `available`. Use the latest two consecutive trials in baseline then optimized order. Identify contributing trials when known. A comparison is a conditional estimate over measured seconds. Document limitations of unequal conditions and coverage. Hydrogen 1 may show these details inside Energy when supplied. Older responses must still render.

## Integration checklist for the owner

1. Collect each branch name, commit or patch, tests run and outstanding checks. Review against the shared checkpoint. Coordinate any contract change here before merging.
2. Integrate Claude, Hydrogen 2, then Hydrogen 1 on the hospital integration branch. Leave main alone until review. Run the [repository checks](../README.md) on the combined tree.
3. In an isolated empty database confirm that no readings, people or savings appear from nowhere. Verify missing and stale heartbeat handling, including a stopped monitor. Keep a real zero visible.
4. In Simulation open an SOS, acknowledge, check the room, resolve, reload and download its report. Confirm that device history stays separate and that an active device SOS remains visible during drills.
5. Recompute an energy comparison from its two run IDs, Wh and covered seconds. Verify an increase, a gap and a missing meter. Test narrow phone and kiosk layouts. Record WAN removal separately from gateway loss.
6. Record physical checks as pending until performed. No one in this split should wire, flash, deploy, expose the gateway externally or enable physical outputs.

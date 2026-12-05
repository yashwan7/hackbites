import test from "node:test";
import assert from "node:assert/strict";
import {
  bool,
  continuitySummary,
  duration,
  energyView,
  fmt,
  getAnnouncement,
  parseContinuityResponse,
  stamp,
} from "../src/consoleState.js";

test("formatting preserves real zero and false while marking missing as dash", () => {
  assert.equal(fmt(0, " W", 4), "0 W");
  assert.equal(fmt(-1.25, " Wh", 2), "-1.25 Wh");
  assert.equal(fmt(null, " W"), "—");
  assert.equal(fmt(undefined, " W"), "—");
  assert.equal(fmt(Number.NaN, " W"), "—");
  assert.equal(fmt(Number.POSITIVE_INFINITY, " W"), "—");

  assert.equal(bool(false, "Triggered", "Inactive"), "Inactive");
  assert.equal(bool(true, "Triggered", "Inactive"), "Triggered");
  assert.equal(bool(null, "Triggered", "Inactive"), "—");
  assert.equal(bool(undefined, "Triggered", "Inactive"), "—");

  assert.equal(duration(0), "0m 00s");
  assert.equal(duration(65), "1m 05s");
  assert.equal(duration(null), "—");
  assert.equal(duration(Number.NaN), "—");

  assert.equal(stamp(null), "No sample");
  assert.equal(stamp("not-a-date"), "No sample");
});

test("continuity parser handles valid states including sequence 0 and rejects invalid payloads", () => {
  const unavail = parseContinuityResponse({
    ok: true,
    status: 200,
    data: {
      schema_version: 1,
      source: "hardware",
      status: "unavailable",
      sequence: null,
      last_seen_at: null,
      stale_after_s: null,
    },
  });
  assert.equal(unavail.valid, true);
  assert.equal(unavail.state, "unavailable");

  const reportingZero = parseContinuityResponse({
    ok: true,
    status: 200,
    data: {
      schema_version: 1,
      source: "hardware",
      status: "reporting",
      sequence: 0,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
  });
  assert.equal(reportingZero.valid, true);
  assert.equal(reportingZero.state, "reporting");
  assert.equal(reportingZero.sequence, 0);

  const summary = continuitySummary(reportingZero, {
    demo: false,
    lost: false,
  });
  assert.equal(summary.label, "Reporting");
  assert.equal(summary.tone, "ok");
  assert.equal(summary.sequenceText, "#0");
  assert.match(summary.lastSeenText, /\(historical\)$/);
  assert.equal(summary.timeoutText, "5 s");

  const lostSummary = continuitySummary(reportingZero, {
    demo: false,
    lost: true,
  });
  assert.notEqual(lostSummary.tone, "ok");
  assert.equal(lostSummary.label, "Historical snapshot");
  assert.match(lostSummary.lastSeenText, /\(before disconnect\)$/);

  const stale = parseContinuityResponse({
    ok: true,
    status: 200,
    data: {
      schema_version: 1,
      source: "hardware",
      status: "stale",
      sequence: 4294967295,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
  });
  assert.equal(stale.valid, true);
  assert.equal(stale.state, "stale");
  const staleSummary = continuitySummary(stale, { demo: false, lost: false });
  assert.equal(staleSummary.label, "Stale");
  assert.equal(staleSummary.tone, "warn");
  assert.equal(staleSummary.sequenceText, "#4294967295");

  const badCases = [
    {
      schema_version: 2,
      source: "hardware",
      status: "reporting",
      sequence: 1,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "simulated",
      status: "reporting",
      sequence: 1,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "healthy",
      sequence: 1,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "reporting",
      sequence: -1,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "reporting",
      sequence: 4294967296,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "reporting",
      sequence: null,
      last_seen_at: null,
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "unavailable",
      sequence: 1,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "reporting",
      sequence: 1,
      last_seen_at: "2026-12-04T09:00:00",
      stale_after_s: 5,
    },
    {
      schema_version: 1,
      source: "hardware",
      status: "reporting",
      sequence: 1,
      last_seen_at: "2026-12-04T09:00:00Z",
      stale_after_s: 0,
    },
    null,
    [],
  ];
  for (const data of badCases) {
    const parsed = parseContinuityResponse({ ok: true, status: 200, data });
    assert.equal(parsed.state, "invalid");
    assert.equal(parsed.valid, false);
    const sum = continuitySummary(parsed, { demo: false, lost: false });
    assert.notEqual(sum.tone, "ok");
  }
});

test("continuity handles absent route, timeout, server error, and simulation exclusion", () => {
  const absent = parseContinuityResponse({ ok: false, status: 404, data: null });
  assert.equal(absent.state, "absent");
  assert.notEqual(
    continuitySummary(absent, { demo: false, lost: false }).tone,
    "ok",
  );

  const timeout = parseContinuityResponse({
    ok: false,
    status: null,
    data: null,
    errorKind: "timeout",
  });
  assert.equal(timeout.state, "timeout");
  assert.equal(
    continuitySummary(timeout, { demo: false, lost: false }).tone,
    "warn",
  );

  const err500 = parseContinuityResponse({ ok: false, status: 500, data: null });
  assert.equal(err500.state, "error");
  assert.equal(
    continuitySummary(err500, { demo: false, lost: false }).lastSeenText,
    "HTTP 500",
  );

  const sim = continuitySummary(null, { demo: true, lost: false });
  assert.equal(sim.label, "Excluded in simulation");
  assert.equal(sim.tone, "");
});

test("energyView supports both checkpoint and additive contracts without browser estimation", () => {
  const legacyNegative = energyView({
    power_w: 0,
    meter_ts: 1796200000,
    wh: 1.5,
    seconds: 120,
    comparison_wh: -0.45,
    runs: [
      {
        id: 2,
        mode: "optimized",
        start: 1796200100,
        stop: 1796200160,
        mean_w: 1.8,
        seconds: 60,
        wh: 0.03,
      },
      {
        id: 1,
        mode: "baseline",
        start: 1796200000,
        stop: 1796200060,
        mean_w: 0.9,
        seconds: 60,
        wh: 0.015,
      },
    ],
  });
  assert.equal(legacyNegative.comparisonLabel, "Extra energy used");
  assert.equal(legacyNegative.comparisonValue, "0.45 Wh");
  assert.equal(legacyNegative.pairLabel, null);
  assert.equal(legacyNegative.runs[0].roleTag, null);
  assert.match(legacyNegative.runs[0].metricsText, /1m 00s covered/);

  const additive = energyView({
    power_w: null,
    meter_ts: 1796200000,
    wh: 2.0,
    seconds: 180,
    comparison_wh: 0,
    comparison: {
      status: "available",
      baseline_id: 10,
      optimized_id: 11,
    },
    runs: [
      {
        id: 11,
        mode: "optimized",
        start: 1796200100,
        stop: 1796200160,
        mean_w: 1.0,
        seconds: 45,
        elapsed_s: 60,
        coverage_fraction: 0.75,
        wh: 0.0125,
      },
      {
        id: 10,
        mode: "baseline",
        start: 1796200000,
        stop: 1796200060,
        mean_w: 1.0,
        seconds: 60,
        elapsed_s: 60,
        coverage_fraction: 1,
        wh: 0.01667,
      },
    ],
  });
  assert.equal(additive.meterStale, true);
  assert.equal(additive.comparisonLabel, "Energy difference");
  assert.equal(additive.comparisonValue, "0 Wh");
  assert.equal(additive.pairLabel, "Baseline #10 vs Comparison #11");
  assert.equal(additive.runs[0].roleTag, "Pair comparison");
  assert.equal(additive.runs[1].roleTag, "Pair baseline");
  assert.match(additive.runs[0].metricsText, /0m 45s covered · 1m 00s elapsed · 75% coverage/);

  const insufficient = energyView({
    power_w: 0.96,
    meter_ts: 1796200200,
    wh: 0.1,
    seconds: 10,
    comparison_wh: null,
    comparison: {
      status: "insufficient_data",
      baseline_id: 3,
      optimized_id: 4,
    },
    runs: [],
  });
  assert.equal(insufficient.comparisonValue, "—");
  assert.match(insufficient.comparisonNote, /withheld/i);
  assert.equal(insufficient.pairLabel, "Baseline #3 vs Comparison #4");
});

test("getAnnouncement stays silent on routine polls and speaks only on transitions", () => {
  const base = {
    lost: false,
    hazard: "OPTIMAL",
    room: "Room A",
    activeId: null,
    activeStatus: null,
    activeCategory: null,
    liveSOS: false,
    continuityState: "unavailable",
  };
  assert.equal(getAnnouncement(null, base, { demo: false }), null);
  assert.equal(getAnnouncement(base, { ...base }, { demo: false }), null);

  assert.match(
    getAnnouncement(base, { ...base, lost: true }, { demo: false }),
    /Gateway disconnected/,
  );
  assert.match(
    getAnnouncement(
      base,
      { ...base, activeId: "SOS-1", activeStatus: "open", activeCategory: "manual" },
      { demo: true },
    ),
    /Local SOS opened/,
  );
  assert.match(
    getAnnouncement(
      base,
      { ...base, liveSOS: true },
      { demo: true },
    ),
    /device SOS is active/,
  );
  assert.match(
    getAnnouncement(
      base,
      { ...base, continuityState: "stale" },
      { demo: false },
    ),
    /NXP heartbeat monitor stale/,
  );
});

export const NODE_A = "node_breathe_1";
export const NODE_B = "node_breathe_2";

export const REASONS = {
  smoke: "Air warning",
  fire: "Flame alert",
  panic: "SOS button",
  manual: "Manual SOS",
  unknown: "Room alert",
};

export const HAZARD_LABELS = {
  WAITING: "Awaiting readings",
  PARTIAL: "Incomplete readings",
  STALE: "Readings expired",
  CALIBRATING: "Sensors warming up",
  OPTIMAL: "Within prototype thresholds",
  DEGRADED_AIR: "Review room air",
  CRITICAL_FIRE: "Flame warning",
  CRITICAL_GAS: "Air warning",
};

export const NODE_STATUSES = {
  missing: "No readings",
  stale: "Stale",
  warming: "Warming up",
  reporting: "Reporting",
};

export const PENALTY_LABELS = {
  air: "Air (MQ135)",
  voc: "VOC (MQ3)",
  thermal: "Thermal (Temp/RH)",
  sound: "Sound (RMS)",
};

const CONTINUITY_STATUSES = new Set(["unavailable", "reporting", "stale"]);
const COMPARISON_STATUSES = new Set([
  "no_pair",
  "in_progress",
  "insufficient_data",
  "available",
]);
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function fmt(n, unit = "", digits = 2) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-IN", { maximumFractionDigits: digits }) + unit;
}

export function stamp(t) {
  if (t == null) return "No sample";
  const d =
    typeof t === "number"
      ? Number.isFinite(t)
        ? new Date(t * 1000)
        : null
      : new Date(t);
  if (!d || Number.isNaN(d.getTime())) return "No sample";
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function seconds(t) {
  return Date.parse(t) / 1000;
}

export function duration(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const total = Math.max(0, Math.floor(n));
  return Math.floor(total / 60) + "m " + String(total % 60).padStart(2, "0") + "s";
}

export function bool(v, on, off) {
  if (typeof v !== "boolean") return "—";
  return v ? on : off;
}

export function latestNodeTimestamp(nodes) {
  if (!nodes || typeof nodes !== "object") return null;
  let latest = null;
  for (const node of [nodes[NODE_A], nodes[NODE_B]]) {
    const ts = node?.ts;
    if (typeof ts === "number" && Number.isFinite(ts)) {
      latest = latest == null ? ts : Math.max(latest, ts);
    }
  }
  return latest;
}

export function parseContinuityResponse({
  ok,
  status,
  data,
  errorKind = null,
}) {
  if (errorKind === "timeout") return { state: "timeout", valid: false };
  if (errorKind === "network") return { state: "unreachable", valid: false };
  if (status === 404 || status === 501) return { state: "absent", valid: false };
  if (!ok) {
    return {
      state: "error",
      httpStatus: typeof status === "number" ? status : null,
      valid: false,
    };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { state: "invalid", valid: false };
  }
  const {
    schema_version: schemaVersion,
    source,
    status: monitorStatus,
    sequence,
    last_seen_at: lastSeenAt,
    stale_after_s: staleAfterS,
  } = data;

  if (schemaVersion !== 1 || source !== "hardware") {
    return { state: "invalid", valid: false };
  }
  if (!CONTINUITY_STATUSES.has(monitorStatus)) {
    return { state: "invalid", valid: false };
  }
  const validSeq =
    sequence === null ||
    (typeof sequence === "number" &&
      Number.isInteger(sequence) &&
      sequence >= 0 &&
      sequence <= 4294967295);
  const validLastSeen =
    lastSeenAt === null ||
    (typeof lastSeenAt === "string" &&
      UTC_ISO_RE.test(lastSeenAt) &&
      !Number.isNaN(Date.parse(lastSeenAt)));
  const validTimeout =
    staleAfterS === null ||
    (typeof staleAfterS === "number" &&
      Number.isFinite(staleAfterS) &&
      staleAfterS > 0);

  if (!validSeq || !validLastSeen || !validTimeout) {
    return { state: "invalid", valid: false };
  }
  if ((sequence === null) !== (lastSeenAt === null)) {
    return { state: "invalid", valid: false };
  }
  if (monitorStatus === "unavailable" && sequence !== null) {
    return { state: "invalid", valid: false };
  }
  if (
    (monitorStatus === "reporting" || monitorStatus === "stale") &&
    sequence === null
  ) {
    return { state: "invalid", valid: false };
  }

  return {
    state: monitorStatus,
    valid: true,
    sequence,
    lastSeenAt,
    staleAfterS,
  };
}

export function continuitySummary(continuity, { demo, lost }) {
  if (demo) {
    return {
      label: "Excluded in simulation",
      tone: "",
      sequenceText: "—",
      lastSeenText: "Not queried in simulation",
      timeoutText: "—",
      note: "Hardware heartbeat is excluded from drill metrics.",
    };
  }

  const hasHistory =
    continuity &&
    continuity.valid &&
    continuity.sequence != null &&
    continuity.lastSeenAt != null;
  const sequenceText = hasHistory ? "#" + String(continuity.sequence) : "—";
  const lastSeenText = hasHistory
    ? stamp(continuity.lastSeenAt) + " (historical)"
    : "No confirmed sample";
  const timeoutText =
    continuity?.valid && continuity.staleAfterS != null
      ? fmt(continuity.staleAfterS, " s", 1)
      : "—";

  if (lost) {
    return {
      label: hasHistory ? "Historical snapshot" : "Gateway disconnected",
      tone: "warn",
      sequenceText,
      lastSeenText: hasHistory
        ? stamp(continuity.lastSeenAt) + " (before disconnect)"
        : "Unavailable while gateway disconnected",
      timeoutText,
      note: "Gateway connection is lost; cached monitor state cannot confirm live progress.",
    };
  }

  if (!continuity || continuity.state === "loading") {
    return {
      label: "Checking monitor",
      tone: "",
      sequenceText: "—",
      lastSeenText: "Pending",
      timeoutText: "—",
      note: "Checking optional NXP continuity endpoint.",
    };
  }

  switch (continuity.state) {
    case "reporting":
      return {
        label: "Reporting",
        tone: "ok",
        sequenceText,
        lastSeenText,
        timeoutText,
        note: "Companion board counter advancing within timeout. Reports sender progress only; not internet, sensor health, safety or failover.",
      };
    case "stale":
      return {
        label: "Stale",
        tone: "warn",
        sequenceText,
        lastSeenText,
        timeoutText,
        note: "No confirmed progress within timeout or monitor stopped. Requires renewed progress to recover.",
      };
    case "unavailable":
      return {
        label: "Unavailable",
        tone: "",
        sequenceText: "—",
        lastSeenText: "No confirmed sample",
        timeoutText,
        note: "Monitor active with no confirmed progress yet.",
      };
    case "absent":
      return {
        label: "Monitor route absent",
        tone: "",
        sequenceText: "—",
        lastSeenText: "Not available",
        timeoutText: "—",
        note: "Optional /api/continuity service is not present on this gateway.",
      };
    case "timeout":
      return {
        label: "Monitor timed out",
        tone: "warn",
        sequenceText: "—",
        lastSeenText: "Request timed out",
        timeoutText: "—",
        note: "Continuity request timed out. Room polling continues independently.",
      };
    case "unreachable":
      return {
        label: "Monitor unreachable",
        tone: "warn",
        sequenceText: "—",
        lastSeenText: "Request failed",
        timeoutText: "—",
        note: "Could not reach continuity endpoint. Room polling continues independently.",
      };
    case "error":
      return {
        label: "Monitor error",
        tone: "warn",
        sequenceText: "—",
        lastSeenText:
          continuity.httpStatus != null
            ? "HTTP " + continuity.httpStatus
            : "Request error",
        timeoutText: "—",
        note: "Continuity endpoint failed. Room polling continues independently.",
      };
    case "invalid":
    default:
      return {
        label: "Invalid monitor response",
        tone: "warn",
        sequenceText: "—",
        lastSeenText: "Schema check failed",
        timeoutText: "—",
        note: "Continuity response failed contract validation.",
      };
  }
}

export function energyView(energy) {
  const e = energy && typeof energy === "object" ? energy : {};
  const runs = Array.isArray(e.runs) ? e.runs : [];
  const activeRun = runs.find((r) => r && r.stop == null) ?? null;

  const rawComp = e.comparison;
  const hasCompObject =
    Boolean(rawComp) &&
    typeof rawComp === "object" &&
    !Array.isArray(rawComp) &&
    COMPARISON_STATUSES.has(rawComp.status);

  const compStatus = hasCompObject ? rawComp.status : null;
  const baselineId =
    hasCompObject && Number.isInteger(rawComp.baseline_id)
      ? rawComp.baseline_id
      : null;
  const optimizedId =
    hasCompObject && Number.isInteger(rawComp.optimized_id)
      ? rawComp.optimized_id
      : null;

  const hasComparisonValue =
    typeof e.comparison_wh === "number" && Number.isFinite(e.comparison_wh);

  let comparisonLabel = "Comparison estimate";
  let comparisonValue = "—";
  let comparisonTone = "";
  let comparisonNote = "";

  if (hasComparisonValue) {
    if (e.comparison_wh < 0) {
      comparisonLabel = "Extra energy used";
      comparisonValue = fmt(Math.abs(e.comparison_wh), " Wh", 5);
      comparisonTone = "warn";
      comparisonNote =
        "Comparison period averaged more power than baseline (retained as extra use). Conditional estimate over measured seconds.";
    } else if (e.comparison_wh === 0) {
      comparisonLabel = "Energy difference";
      comparisonValue = fmt(0, " Wh", 5);
      comparisonTone = "";
      comparisonNote =
        "Measured mean power matched between baseline and comparison (0 Wh difference).";
    } else {
      comparisonLabel = "Estimated energy avoided";
      comparisonValue = fmt(e.comparison_wh, " Wh", 5);
      comparisonTone = "ok";
      comparisonNote =
        "Conditional estimate over measured comparison seconds. Operator must verify comparable conditions.";
    }
  } else if (compStatus === "in_progress" || (!compStatus && activeRun)) {
    comparisonTone = "";
    comparisonNote =
      "Comparison unavailable while a period is in progress. Stop the open run to evaluate.";
  } else if (compStatus === "insufficient_data") {
    comparisonTone = "warn";
    comparisonNote =
      "Comparison withheld: one or both contributing periods lack sufficient valid meter coverage.";
  } else if (compStatus === "no_pair") {
    comparisonTone = "";
    comparisonNote =
      "Comparison unavailable: record a completed baseline followed by a completed comparison period.";
  } else {
    comparisonTone = "";
    comparisonNote =
      "Comparison unavailable: requires two consecutive completed periods (baseline then comparison) with valid meter readings.";
  }

  let pairLabel = null;
  if (baselineId != null && optimizedId != null) {
    pairLabel = `Baseline #${baselineId} vs Comparison #${optimizedId}`;
  } else if (baselineId != null) {
    pairLabel = `Baseline #${baselineId}`;
  } else if (optimizedId != null) {
    pairLabel = `Comparison #${optimizedId}`;
  }

  const meterStale =
    e.power_w == null &&
    typeof e.meter_ts === "number" &&
    Number.isFinite(e.meter_ts);

  const formattedRuns = runs.map((r) => {
    const idTag = r.id != null ? ` #${r.id}` : "";
    const title =
      (r.mode === "baseline" ? "Baseline" : "Comparison") +
      idTag +
      " · " +
      stamp(r.start) +
      (r.stop ? "" : " · In progress");

    let roleTag = null;
    if (baselineId != null && r.id === baselineId) roleTag = "Pair baseline";
    if (optimizedId != null && r.id === optimizedId) roleTag = "Pair comparison";

    const parts = [
      fmt(r.mean_w, " W avg", 4),
      duration(r.seconds) + " covered",
    ];
    if (typeof r.elapsed_s === "number" && Number.isFinite(r.elapsed_s)) {
      parts.push(duration(r.elapsed_s) + " elapsed");
    }
    if (
      typeof r.coverage_fraction === "number" &&
      Number.isFinite(r.coverage_fraction)
    ) {
      parts.push(
        Math.round(Math.max(0, Math.min(1, r.coverage_fraction)) * 100) +
          "% coverage",
      );
    }
    parts.push(fmt(r.wh, " Wh", 5));

    return {
      key: r.id ?? `${r.mode}-${r.start}`,
      title,
      roleTag,
      metricsText: parts.join(" · "),
      inProgress: r.stop == null,
    };
  });

  const compStatusTone =
    compStatus === "insufficient_data"
      ? "warn"
      : compStatus === "available"
        ? "ok"
        : "";

  return {
    activeRun,
    compStatus,
    compStatusTone,
    baselineId,
    optimizedId,
    pairLabel,
    hasComparisonValue,
    comparisonLabel,
    comparisonValue,
    comparisonTone,
    comparisonNote,
    meterStale,
    runs: formattedRuns,
  };
}

export function getAnnouncement(prev, curr, { demo }) {
  if (!prev) return null;
  const parts = [];

  if (prev.lost !== curr.lost) {
    parts.push(
      curr.lost
        ? "Gateway disconnected. Displayed values are cached snapshots and write actions are disabled."
        : "Gateway reconnected. Live updates resumed.",
    );
  }

  if (!prev.activeId && curr.activeId) {
    parts.push(
      `Alert: Local SOS opened for ${curr.room}. ${
        REASONS[curr.activeCategory] ?? "Room alert"
      }.`,
    );
  } else if (prev.activeId && !curr.activeId) {
    parts.push("Local SOS resolved.");
  } else if (
    prev.activeId &&
    curr.activeId === prev.activeId &&
    prev.activeStatus !== curr.activeStatus
  ) {
    parts.push(`Active SOS status changed to ${curr.activeStatus}.`);
  }

  if (!curr.lost && prev.hazard !== curr.hazard) {
    parts.push(
      `Room status updated: ${HAZARD_LABELS[curr.hazard] ?? curr.hazard}.`,
    );
  }

  if (demo && prev.liveSOS !== curr.liveSOS) {
    parts.push(
      curr.liveSOS
        ? "Alert: A device SOS is active on the gateway."
        : "Device SOS cleared.",
    );
  }

  if (!demo && !curr.lost && prev.continuityState !== curr.continuityState) {
    const cLabel =
      curr.continuityState === "reporting"
        ? "NXP heartbeat monitor reporting."
        : curr.continuityState === "stale"
          ? "NXP heartbeat monitor stale."
          : curr.continuityState === "error" ||
              curr.continuityState === "timeout" ||
              curr.continuityState === "invalid"
            ? "NXP heartbeat monitor check degraded."
            : null;
    if (cLabel) parts.push(cLabel);
  }

  return parts.length ? parts.join(" ") : null;
}

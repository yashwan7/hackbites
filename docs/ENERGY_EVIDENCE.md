# Recomputing the fan comparison

Device mode accepts a ready Node B sample with explicit DC, meter_ok, positive voltage and nonnegative current. These flags are a declaration by the sender. Validate the meter and voltage source independently before enabling them. The owner reports a 12 V, 0.8 A fan, equivalent to 9.6 W at its nominal rating. Confirm the physical label and current sensor range. Do not substitute this rating for a measured value. The physical measurement path remains on hold.

Each accepted pair of consecutive valid samples contributes the **later** power × elapsed seconds / 3600 Wh. A duplicate, missing pair, invalid meter or gap over 15 seconds earns no interval across that gap. Zero current is valid. The first reading establishes a starting point. Starting or stopping a period resets the interval anchor. A delayed pair before the active start can contribute to the overall measured total only. Late arrivals after closure cannot rewrite a closed trial. Measured totals span retained history.

The station returns the latest 20 runs. For each, mean W = 3600 × Wh / covered seconds. Coverage fraction = covered seconds / elapsed period seconds. The simulator uses its own sample clock for trial boundaries. Invalid boundaries, missing evidence and unsupported historical trials leave coverage unavailable. Power now expires with device freshness. Recorded energy remains historical.

Only the latest consecutive completed baseline then comparison can produce a difference. Both need supported coverage and ordered boundaries. For baseline B and comparison C, compute (mean W of B − mean W of C) × covered seconds of C / 3600. A negative result means extra energy. A zero means equal means. Null means insufficient evidence. Coverage can be partial. Check similar conditions, duration and missing periods before interpreting the difference.

**Worked arithmetic with test inputs** · A baseline uses 2 W for 30 covered seconds out of 40. A comparison uses 1 W for 15 covered seconds out of 30. Coverage is 75% and 50%. The conditional difference over those 15 seconds is 1 × 15 / 3600 = 0.004167 Wh. This example is excluded from device data.

Use /api/station for this calculation. The earlier engineering simulation contains separate illustrative carbon assumptions.

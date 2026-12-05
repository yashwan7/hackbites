"""Room Health Score and escalation level: the reference logic.

This is the historical MQTT simulator formula, not the approved physical-node score.
The actual hardware has MQ135 and MQ7; MQ3 here is a compatibility fixture.
mq135 and mq3 are RATIOS to the clean-air baseline measured at start-up (1.0 = clean air,
2.0 = twice the clean-air reading). Ratios make the logic independent of each sensor's raw ADC.
"""
import math

BANDS = ((70, "safe"), (50, "warn"), (0, "danger"))


def _penalty(value: float, good: float, bad: float, max_pen: float) -> float:
    if value <= good:
        return 0.0
    if value >= bad:
        return max_pen
    return max_pen * (value - good) / (bad - good)


def health_score(mq135: float, mq3: float, temp: float, flame: bool) -> int:
    if flame:
        return 0
    pen = (_penalty(mq135, 1.2, 2.0, 55)     # smoke / toxic air
           + _penalty(mq3, 1.2, 2.0, 45)     # solvent / chemical fumes
           + _penalty(temp, 32.0, 45.0, 25))  # heat stress / fire build-up
    # round half UP (same as C: (int)(x + 0.5)); Python's round() would round 72.5 to 72
    return max(0, min(100, math.floor(100 - pen + 0.5)))


def band(score: int) -> str:
    for limit, name in BANDS:
        if score >= limit:
            return name
    return "danger"


def escalation_level(score: int, flame: bool, overload: bool, distress: bool) -> int:
    """0 normal, 1 warn, 2 danger (SOS), 3 fire (SOS). Mirrors the FRDM ladder."""
    if flame:
        return 3
    if score < 50 or overload or distress:
        return 2
    if score < 70:
        return 1
    return 0

"""Independent Python reference for the firmware int8 arithmetic.

Written from the scheme documented in firmware/nxp-connectivity/link_model.h,
not translated line by line, so agreement with the C build is meaningful.
"""

FEATURES = ["rssi_dbm_milli", "pdr_permille", "rtt_ms_milli",
            "jitter_ms_milli", "max_loss_burst", "availability_permille"]


def rshift_round(v: int, shift: int) -> int:
    """Divide by 2**shift, rounding half away from zero."""
    if shift == 0:
        return v
    q, r = divmod(abs(v), 1 << shift)
    if 2 * r >= (1 << shift):
        q += 1
    return q if v >= 0 else -q


def clamp(v: int, lo: int, hi: int) -> int:
    return max(lo, min(hi, v))


def quantize_input(x: int, offset: int, mult: int, shift: int, zero_point: int) -> int:
    return clamp(rshift_round((x - offset) * mult, shift) + zero_point, -128, 127)


def dense(inp, layer):
    in_n, out_n = layer["in_n"], layer["out_n"]
    if not (0 < in_n <= 32 and 0 < out_n <= 32) or len(inp) != in_n:
        raise ValueError("shape")
    out = []
    for o in range(out_n):
        acc = layer["bias"][o] if layer.get("bias") else 0
        for i in range(in_n):
            acc += (inp[i] - layer["in_zero_point"]) * layer["weights"][o * in_n + i]
        if not -(2 ** 31) <= acc < 2 ** 31:
            raise OverflowError("int32 accumulator")
        v = rshift_round(acc * layer["out_mult"], layer["out_shift"]) + layer["out_zero_point"]
        out.append(clamp(v, layer["act_min"], layer["act_max"]))
    return out


def infer(features, manifest):
    """Returns (state, score, risk, confidence) for an approved manifest."""
    q = manifest["quantization"]
    if any(f == -1 for f in features):
        return ("insufficient", -1, -1, -1)
    x = [quantize_input(f, i["offset"], i["mult"], i["shift"], i["zero_point"])
         for f, i in zip(features, q["input"])]
    try:
        for layer in q["layers"]:
            x = dense(x, layer)
    except (ValueError, OverflowError):
        return ("model_unavailable", -1, -1, -1)
    h = q["head"]
    vals = [rshift_round((x[h[k]] - h["zero_point"]) * h["mult"], h["shift"])
            for k in ("score_index", "risk_index", "confidence_index")]
    if any(not 0 <= v <= 1000 for v in vals):
        return ("model_unavailable", -1, -1, -1)
    return ("ready", *vals)

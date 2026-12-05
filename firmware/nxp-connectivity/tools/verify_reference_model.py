#!/usr/bin/env python3
"""Verify a TFLite artifact against its recorded hash, tensor contract and golden vector.

Defaults are the published REsq-mesh Nirantara INT8 model. The model file is not
vendored here; pass the path to a copy (REsq-mesh: ml/nirantara_network/).

    python3 tools/verify_reference_model.py /path/nirantara_network_model_int8.tflite

Exit status 0 only when every check matches. Needs ai-edge-litert (or tflite-runtime).
"""
import argparse
import hashlib
import json
import sys

NIRANTARA = {
    "sha256": "e4875d1643ebb1ac08284e64e41f5307b068eca018527a4291cb14f7787aae9d",
    "input": {"shape": [1, 22], "dtype": "int8", "scale": 0.11253108829259872, "zero_point": 74},
    "output": {"shape": [1, 3], "dtype": "int8", "scale": 0.00390625, "zero_point": -128},
    "classes": ["CRITICAL", "DEGRADING", "HEALTHY"],
    "golden": {
        "input": [59, 70, 69, 71, 68, 73, 70, 70, 74, 88, 71, 94, 81, 75, 68, 86, 98, 71, 87, 75, 74, 74],
        "output": [-128, 75, -75],
        "label": "DEGRADING",
    },
}


def verify(model_path, spec=NIRANTARA):
    import numpy as np

    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        from tflite_runtime.interpreter import Interpreter

    report = {"model": model_path}
    with open(model_path, "rb") as f:
        report["sha256"] = hashlib.sha256(f.read()).hexdigest()
    it = Interpreter(model_path=model_path)
    it.allocate_tensors()
    i, o = it.get_input_details()[0], it.get_output_details()[0]
    report["input"] = {"shape": i["shape"].tolist(), "dtype": i["dtype"].__name__, "scale": i["quantization"][0], "zero_point": i["quantization"][1]}
    report["output"] = {"shape": o["shape"].tolist(), "dtype": o["dtype"].__name__, "scale": o["quantization"][0], "zero_point": o["quantization"][1]}
    it.set_tensor(i["index"], np.array([spec["golden"]["input"]], dtype=np.int8))
    it.invoke()
    out = it.get_tensor(o["index"])[0].tolist()
    report["golden_output"] = out
    report["golden_label"] = spec["classes"][int(max(range(len(out)), key=out.__getitem__))]
    report["checks"] = {
        "sha256": report["sha256"] == spec["sha256"],
        "input": report["input"] == spec["input"],
        "output": report["output"] == spec["output"],
        "golden_output": out == spec["golden"]["output"],
        "golden_label": report["golden_label"] == spec["golden"]["label"],
    }
    report["ok"] = all(report["checks"].values())
    return report


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("model")
    r = verify(ap.parse_args().model)
    print(json.dumps(r, indent=2))
    sys.exit(0 if r["ok"] else 1)

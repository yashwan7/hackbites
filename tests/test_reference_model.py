"""Reference Nirantara artifact check. Skipped unless TRIARCH_REFERENCE_MODEL points at a copy."""

import importlib.util
import os
from pathlib import Path

import pytest

MODEL = os.getenv("TRIARCH_REFERENCE_MODEL")
TOOL = Path(__file__).resolve().parents[1] / "firmware/nxp-connectivity/tools/verify_reference_model.py"


def _interpreter_available():
    return any(importlib.util.find_spec(m) for m in ("ai_edge_litert", "tflite_runtime"))


@pytest.mark.skipif(not MODEL or not _interpreter_available(), reason="set TRIARCH_REFERENCE_MODEL and install ai-edge-litert")
def test_reference_model_hash_contract_and_golden_vector():
    spec = importlib.util.spec_from_file_location("verify_reference_model", TOOL)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    report = mod.verify(MODEL)
    assert report["checks"] == {k: True for k in report["checks"]}, report


def test_triarch_contract_is_not_the_reference_contract():
    """The six TRIARCH metrics cannot fill the 22-input reference model without invented values."""
    from backend.triarch_hub.routes import MODEL_STATUS

    assert MODEL_STATUS["state"] == "MODEL_UNAVAILABLE"
    assert len(MODEL_STATUS["triarch_contract"]) == 6
    nirantara = MODEL_STATUS["reference_models"][0]
    assert nirantara["inputs"] == 22 and nirantara["sha256"].startswith("e4875d16")

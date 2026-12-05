"""Host checks for firmware/nxp-connectivity (parser, int8 math, golden-vector structure).

Model golden vectors are PENDING: they run only once model/manifest.json is
owner-approved and carries a validated artifact and its vectors.
"""
import importlib.util
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FW = ROOT / "firmware" / "nxp-connectivity"
MANIFEST = FW / "model" / "manifest.json"
TEMPLATE = FW / "model" / "manifest.template.json"

_spec = importlib.util.spec_from_file_location("nxp_link_reference", HERE / "reference.py")
ref = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ref)

needs_cc = pytest.mark.skipif(
    shutil.which("cc") is None or shutil.which("make") is None, reason="host C compiler/make not available")


@pytest.fixture(scope="module")
def build_dir(tmp_path_factory):
    out = tmp_path_factory.mktemp("nxp-build")
    subprocess.run(["make", "-C", str(HERE), f"BUILD={out}",
                    f"{out}/test_link_protocol", f"{out}/golden_runner"],
                   check=True, capture_output=True, text=True)
    return out


@needs_cc
def test_c_protocol_and_kernel_suite(build_dir):
    run = subprocess.run([str(build_dir / "test_link_protocol")], capture_output=True, text=True)
    assert run.returncode == 0, run.stdout + run.stderr
    assert " 0 failed" in run.stdout


@needs_cc
def test_runner_without_model_answers_unavailable(build_dir):
    requests = (
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\n"
        "TRIARCH-LINK/1 8 1764850010000 1764850020000 20 -1 975 12500 2300 2 990\n"
        "TRIARCH-LINK/1 9 1764850020000 1764850030000 20 -61000 1001 12500 2300 2 990\n"
    )
    run = subprocess.run([str(build_dir / "golden_runner")], input=requests,
                         capture_output=True, text=True, check=True)
    assert run.stdout.splitlines() == [
        "TRIARCH-PRED/1 7 none model_unavailable -1 -1 -1",
        "TRIARCH-PRED/1 8 none insufficient -1 -1 -1",
        "ERROR 3",
    ]


def test_reference_matches_hand_computed_vectors():
    # Same fixed vectors as test_int8_kernels in the C suite.
    assert [ref.rshift_round(v, s) for v, s in [(5, 1), (-5, 1), (4, 1), (-7, 2), (7, 0)]] == [3, -3, 2, -2, 7]
    q = dict(offset=-61000, mult=1, shift=10, zero_point=-5)
    assert [ref.quantize_input(x, **q) for x in (-61000, -50760, -60488, 0, 200000)] == [-5, 5, -4, 55, 127]
    layer = dict(in_n=3, out_n=2, in_zero_point=1, weights=[1, -2, 3, 127, 127, 127], bias=[10, -5],
                 out_mult=3, out_shift=2, out_zero_point=4, act_min=-128, act_max=127)
    assert ref.dense([5, -3, 1], layer) == [21, 0]
    with pytest.raises(OverflowError):
        ref.dense([1], dict(in_n=1, out_n=1, in_zero_point=0, weights=[127], bias=[2 ** 31 - 1],
                            out_mult=1, out_shift=0, out_zero_point=0, act_min=-128, act_max=127))


def test_disabled_header_matches_generator():
    gen = FW / "tools" / "gen_model_header.py"
    run = subprocess.run([sys.executable, str(gen), str(TEMPLATE)], capture_output=True, text=True, check=True)
    assert run.stdout == (FW / "link_model_params.h").read_text()
    assert "#define LINK_MODEL_AVAILABLE 0" in run.stdout


def test_template_has_no_invented_values():
    m = json.loads(TEMPLATE.read_text())
    assert m["status"] == "pending_owner_approval"
    assert all(v is None for v in m["approval"].values())
    assert m["model_version"] is None and m["golden_vectors"] == []
    assert m["quantization"]["input_order"] == ref.FEATURES


@needs_cc
def test_model_golden_vectors(build_dir):
    if not MANIFEST.exists():
        pytest.skip("PENDING: no owner-approved model/manifest.json or validated artifact yet")
    m = json.loads(MANIFEST.read_text())
    check = subprocess.run([sys.executable, str(FW / "tools" / "gen_model_header.py"), "--check", str(MANIFEST)],
                           capture_output=True, text=True)
    if check.returncode != 0:
        pytest.skip("PENDING: manifest not approved:\n" + check.stdout)
    # The approved header must be generated into the firmware tree before this build.
    header = (FW / "link_model_params.h").read_text()
    assert "LINK_MODEL_AVAILABLE 1" in header and m["model_version"] in header
    lines, expected = [], []
    for i, v in enumerate(m["golden_vectors"]):
        f = v["features"]
        lines.append(f"TRIARCH-LINK/1 {i + 1} {v['window_start_ms']} {v['window_end_ms']} "
                     f"{v['sample_count']} " + " ".join(str(x) for x in f))
        state, s, r, c = ref.infer(f, m)
        assert [state, s, r, c] == v["expected"], f"host reference disagrees with manifest vector {i}"
        expected.append(f"TRIARCH-PRED/1 {i + 1} {m['model_version']} {state} {s} {r} {c}")
    run = subprocess.run([str(build_dir / "golden_runner")], input="\n".join(lines) + "\n",
                         capture_output=True, text=True, check=True)
    assert run.stdout.splitlines() == expected

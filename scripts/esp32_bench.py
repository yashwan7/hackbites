"""Submit a USB-connected ESP32's signed probe to an isolated TRIARCH gateway."""

import argparse
import json
import os
import secrets
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient


class BenchError(RuntimeError):
    """A failed handshake or probe with an actionable message."""


BOARD_ERRORS = {
    b"ERR invalid_command": "The board could not parse the signing request.",
    b"ERR unknown_node": "The firmware did not recognize the node number.",
    b"ERR message_size": "The signing message exceeded the firmware buffer.",
    b"ERR signing": "The ESP32 cryptography library could not sign the probe.",
    b"ERR line_too_long": "The signing request exceeded the USB input buffer.",
}


def signed_probe(port, node_number, sequence, timestamp, key):
    # A delimiter clears a partial command left by an earlier serial session.
    port.reset_input_buffer()
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        port.write(b"\nTRIARCH HELLO\n")
        port.flush()
        if port.readline(256).strip() == b"TRIARCH-BENCH/1":
            break
    else:
        raise BenchError(
            "The ESP32 did not answer. Check the port and the bench sketch."
        )

    port.write(f"\nSIGN {node_number} {sequence} {timestamp} {key}\n".encode("ascii"))
    port.flush()
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        raw = port.readline(384).strip()
        if raw.startswith(b"ERR "):
            raise BenchError(
                BOARD_ERRORS.get(raw, "The board rejected the signing request.")
            )
        if raw.startswith(b"{"):
            try:
                packet = json.loads(raw)
            except (UnicodeError, ValueError):
                raise BenchError("The board sent an invalid JSON frame.") from None
            stamp = packet.get("ts")
            payload_key = "mq135" if node_number == 1 else "mq3"
            if (
                packet.get("node") != f"node_breathe_{node_number}"
                or packet.get("seq") != sequence
                or stamp != timestamp
                or packet.get("payload") != {payload_key: 0, "ready": False}
            ):
                raise BenchError("The board returned a frame for a different probe.")
            return packet

    raise BenchError("The board answered the handshake but sent no signed packet.")


def verify_round_trip(client, port, node_number, key):
    clock = client.get("/api/time")
    if clock.status_code != 200:
        raise BenchError("The local gateway clock is unavailable.")
    timestamp = int(clock.json()["server_time"])
    sequence = secrets.randbelow(2**31 - 1) + 1
    packet = signed_probe(port, node_number, sequence, timestamp, key)
    accepted = client.post("/api/ingest", json=packet)
    if accepted.status_code != 201:
        raise BenchError(
            f"The gateway rejected the signed probe (HTTP {accepted.status_code})."
        )

    duplicate = client.post("/api/ingest", json=packet)
    if duplicate.status_code != 409:
        raise BenchError("The gateway did not reject the duplicate sequence.")
    data = client.get("/api/ledger/verify").json()
    if not data["valid"] or data["verified"] != 1:
        raise BenchError("The temporary ledger did not verify one signed reading.")
    return accepted.json()


def main():
    import serial

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True, help="USB serial device for the ESP32")
    parser.add_argument("--node", type=int, choices=(1, 2), default=1)
    args = parser.parse_args()
    key = secrets.token_hex(32)

    try:
        with tempfile.TemporaryDirectory(prefix="triarch-bench-") as directory:
            os.environ.update(
                TRIARCH_DB=str(Path(directory) / "bench.db"),
                TRIARCH_KEY_1=key if args.node == 1 else "",
                TRIARCH_KEY_2=key if args.node == 2 else "",
                TRIARCH_CAPSULE_KEY=secrets.token_hex(32),
                TRIARCH_LEGACY_DEMO="0",
                OTEL_SDK_DISABLED="true",
            )
            from backend.merge_engine.service import app

            # Keep both reset lines inactive when opening the port.
            with serial.Serial(baudrate=115200, timeout=0.4, write_timeout=1) as port:
                port.port = args.port
                port.dtr = False
                port.rts = False
                port.open()
                with TestClient(app) as client:
                    result = verify_round_trip(client, port, args.node, key)
    except (BenchError, serial.SerialException) as exc:
        parser.exit(1, f"{exc}\n")

    print(f"ESP32 node {args.node} signed a USB probe accepted by the gateway.")
    print("Duplicate rejected. Temporary ledger verified.")
    if result.get("score") is None:
        print("Room score is unavailable because the probe reports sensors as unready.")


if __name__ == "__main__":
    main()

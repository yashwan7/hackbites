"""Hardware acceptance test for the FRDM-MCXN236 connectivity firmware.

Talks to the board over its MCU-Link virtual serial port and checks the wire contract
end to end. It writes nothing to the gateway database. The request inputs are a fixed
TEST FIXTURE, not measured radio data, so the replies say nothing about link quality.

Checks, in order:
  1. heartbeat   ``TRIARCH-NXP/1 <n>`` arrives and counts up by one
  2. complete    a complete request gets ``model_unavailable`` (no model) or a
                 ``ready`` reply with permille values (approved model)
  3. missing     an input of -1 gets ``insufficient -1 -1 -1``
  4. replay      a repeated request ID gets no reply
  5. malformed   a malformed line gets no reply
  6. stale       a window older than 30 s behind the board's estimate gets ``insufficient``
  7. alive       a later valid request is still answered (the board is not wedged)

Holds the same lock as ``nxp_host`` and ``continuity``, so it never shares the port.
Round-trip times are measured on the host and include USB latency.

    python -m backend.triarch_hub.nxp_selftest /dev/cu.usbmodemXXXX
"""

import argparse
import fcntl
import json
import os
import select
import sys
import time

from .continuity import path as heartbeat_path

IDLE_RESYNC_S = 5.5  # firmware LINK_IDLE_RESYNC_MS is 5 s: a fresh request-ID baseline after idle
FIXTURE = (12, -60000, 980, 45000, 3000, 1, 1000)  # samples, rssi m-dBm, pdr ‰, rtt µs, jitter µs, burst, avail ‰


class Port:
    def __init__(self, fd):
        self.fd = fd
        self.buf = b""
        self.heartbeats = []
        self.other = []

    def write(self, text):
        data = (text + "\r\n").encode("ascii")
        while data:
            try:
                data = data[os.write(self.fd, data):]
            except BlockingIOError:
                select.select([], [self.fd], [], 0.05)

    def _pump(self, wait):
        if select.select([self.fd], [], [], wait)[0]:
            try:
                chunk = os.read(self.fd, 512)
            except BlockingIOError:
                return
            if not chunk:
                raise OSError("Serial device disconnected")
            self.buf += chunk

    def lines(self, seconds):
        """Yield complete lines for up to ``seconds``; heartbeats are recorded as they pass."""
        deadline = time.monotonic() + seconds
        while True:
            while b"\n" in self.buf:
                raw, self.buf = self.buf.split(b"\n", 1)
                text = raw.decode("ascii", "replace").strip()
                if text.startswith("TRIARCH-NXP/1 "):
                    parts = text.split()
                    if len(parts) == 2 and parts[1].isdigit():
                        self.heartbeats.append((time.monotonic(), int(parts[1])))
                    continue
                if text:
                    yield text
            left = deadline - time.monotonic()
            if left <= 0:
                return
            self._pump(min(left, 0.05))

    def reply(self, rid, seconds):
        """Return (line, rtt_ms) for the PRED reply to ``rid``, or (None, None)."""
        start = time.monotonic()
        for text in self.lines(seconds):
            parts = text.split()
            if parts[:1] == ["TRIARCH-PRED/1"] and len(parts) > 1 and parts[1] == str(rid):
                return text, round((time.monotonic() - start) * 1000, 1)
            if not text.startswith("TRIARCH-NXPDIAG/1"):
                self.other.append(text)
        return None, None


def request(rid, start_ms, end_ms, values=FIXTURE):
    return " ".join(str(x) for x in ("TRIARCH-LINK/1", rid, start_ms, end_ms, *values))


def check_pred(line, rid, states):
    parts = (line or "").split()
    if len(parts) != 7 or parts[0] != "TRIARCH-PRED/1" or parts[1] != str(rid):
        return False, "no well-formed reply"
    state, nums = parts[3], parts[4:]
    if state not in states:
        return False, f"state {state}, expected {' or '.join(states)}"
    try:
        values = [int(x) for x in nums]
    except ValueError:
        return False, "non-integer fields"
    if state == "ready":
        ok = all(0 <= v <= 1000 for v in values)
    else:
        ok = values == [-1, -1, -1]
    return ok, ("" if ok else f"fields {nums} invalid for {state}")


def run(fd, reply_timeout=2.0, heartbeat_window=3.5, clock=time.time):
    port = Port(fd)
    results = []

    def record(name, ok, detail="", **extra):
        results.append({"check": name, "ok": bool(ok), "detail": detail, **extra})

    opened = time.monotonic()
    for _ in port.lines(heartbeat_window):
        pass
    seqs = [s for _, s in port.heartbeats]
    steps = [b - a for a, b in zip(seqs, seqs[1:])]
    record("heartbeat", len(seqs) >= 2 and all(d == 1 for d in steps),
           f"sequences {seqs[:6]}" if seqs else "no TRIARCH-NXP/1 lines", sequences=seqs)
    hint = None

    # Let any earlier host's request-ID baseline expire on the board (IDLE_RESYNC).
    for _ in port.lines(max(0.0, IDLE_RESYNC_S - (time.monotonic() - opened))):
        pass

    base = int(clock()) & 0x0FFFFFFF  # any value works after the idle resync
    end = int(clock() * 1000)
    start = end - 60000

    def ask(name, rid, line, states):
        port.write(line)
        reply, rtt = port.reply(rid, reply_timeout)
        ok, why = check_pred(reply, rid, states)
        record(name, ok, why or reply, request=line, reply=reply, rtt_ms=rtt)
        return reply

    def silent(name, rid, line):
        port.write(line)
        reply, _ = port.reply(rid, reply_timeout)
        record(name, reply is None, "no reply, as required" if reply is None else f"unexpected reply: {reply}",
               request=line, reply=reply)

    complete = ask("complete", base, request(base, start, end), ("model_unavailable", "ready"))
    model_version = complete.split()[2] if complete else None
    missing = list(FIXTURE)
    missing[1] = -1
    ask("missing", base + 1, request(base + 1, start, end, missing), ("insufficient",))
    silent("replay", base + 1, request(base + 1, start, end))
    silent("malformed", base + 2, f"TRIARCH-LINK/1 {base + 2} not-a-request")
    old_end = end - 120000
    ask("stale", base + 3, request(base + 3, old_end - 60000, old_end), ("insufficient",))
    later = int(clock() * 1000)
    ask("alive", base + 4, request(base + 4, later - 60000, later), ("model_unavailable", "ready"))

    answered = [r for r in results if r["check"] in ("complete", "missing", "stale", "alive")]
    if seqs and not any(r["ok"] for r in answered):
        hint = ("Heartbeat present but no replies: the board may be running a damaged or old program "
                "(e.g. after flash programming). Press RESET and run the self-test again.")
    return {
        "ok": all(r["ok"] for r in results),
        "hint": hint,
        "model_version": model_version,
        "fixture": "TEST FIXTURE inputs, not measured radio data",
        "checks": results,
        "unexpected_lines": port.other[:10],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("device", help="NXP MCU-Link virtual serial device path")
    parser.add_argument("--timeout", type=float, default=2.0, help="Seconds to wait for each reply")
    parser.add_argument("--json", action="store_true", help="Print the full result as JSON")
    args = parser.parse_args()

    from .nxp_host import open_port

    heartbeat_path().parent.mkdir(parents=True, exist_ok=True)
    with heartbeat_path().with_suffix(".lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("Another process (nxp_host or continuity) owns the NXP port. Stop it first.")
        fd = open_port(args.device)
        try:
            out = run(fd, reply_timeout=args.timeout)
        finally:
            os.close(fd)
    if args.json:
        print(json.dumps(out, indent=2))
    else:
        for r in out["checks"]:
            rtt = f"  ({r['rtt_ms']} ms round trip)" if r.get("rtt_ms") is not None else ""
            print(f"{'PASS' if r['ok'] else 'FAIL'}  {r['check']:<10} {r['detail']}{rtt}")
        print(f"Model version reported by the board: {out['model_version']}")
        print("Inputs were a test fixture, not measured radio data.")
        if out.get("hint"):
            print("HINT:", out["hint"])
        print("RESULT:", "PASS" if out["ok"] else "FAIL")
    sys.exit(0 if out["ok"] else 1)


if __name__ == "__main__":
    main()

"""NXP connectivity host: the single owner of the FRDM-MCXN236 virtual serial port.

Replaces the read-only ``continuity`` observer when requests are needed. It holds the
same lock file, so the two can never open the port together.

- ``TRIARCH-NXP/1 <n>`` heartbeat lines feed the continuity state (``GET /api/continuity``).
- Every ``--period`` seconds it sends one ``TRIARCH-LINK/1`` request per reporting node,
  built from ``linkhealth.window`` with -1 for unavailable inputs.
- ``TRIARCH-PRED/1`` replies are matched by request ID; an unmatched, malformed or late
  reply is never applied to another request. A request without a reply within
  ``--timeout`` seconds is stored as ``NO_RESPONSE``.
- Rows go to ``nxp_predictions`` in the device database. Gateway room state is not touched.

Run on the gateway host with the verified VCOM path:

    python -m backend.triarch_hub.nxp_host /dev/ttyACM0
"""

import argparse
import fcntl
import os
import select
import signal
import sqlite3
import time

from . import linkhealth
from .continuity import Reader, path as heartbeat_path
from .database import db_path, session

MAX_LINE = 160


class Host:
    def __init__(self, write, period=10.0, timeout=3.0, clock=time.time):
        self.write = write
        self.period = period
        self.timeout = timeout
        self.clock = clock
        self.heartbeat = Reader()
        self.line = bytearray()
        self.pending = {}  # request_id -> (node, window, request_line, sent_at)
        self.next_send = 0.0
        with session(False, write=False) as (db, _):
            last = db.execute("SELECT max(request_id) FROM nxp_predictions WHERE source='hardware'").fetchone()[0]
        self.request_id = 0 if last is None else (last + 1) % 2**32

    def _db(self):
        db = sqlite3.connect(db_path(False), timeout=8)
        db.row_factory = sqlite3.Row
        return db

    def feed(self, chunk):
        for byte in chunk:
            if byte != 10:
                if len(self.line) <= MAX_LINE:
                    self.line.append(byte)
                continue
            raw = bytes(self.line)
            self.line.clear()
            if len(raw) > MAX_LINE:
                continue
            if raw.startswith(b"TRIARCH-NXP/1 "):
                self.heartbeat.feed(raw + b"\n")
            elif raw.startswith(b"TRIARCH-PRED/1 "):
                self.reply(raw.decode("ascii", "replace").rstrip("\r"))

    def reply(self, text):
        parsed = linkhealth.parse_prediction(text)
        if not parsed or parsed["request_id"] not in self.pending:
            return  # malformed, stale or not ours: never applied to another request
        node, w, req, sent = self.pending.pop(parsed["request_id"])
        db = self._db()
        try:
            linkhealth.store_prediction(db, node, w, parsed["request_id"], sent, req, text, "hardware", received_at=self.clock())
            db.commit()
        finally:
            db.close()

    def tick(self):
        now = self.clock()
        expired = [rid for rid, (_, _, _, sent) in self.pending.items() if now - sent > self.timeout]
        if expired:
            db = self._db()
            try:
                for rid in expired:
                    node, w, req, sent = self.pending.pop(rid)
                    linkhealth.store_prediction(db, node, w, rid, sent, req, None, "hardware", error="timeout")
                db.commit()
            finally:
                db.close()
        if now < self.next_send:
            return
        self.next_send = now + self.period
        with session(False, write=False) as (db, _):
            current = linkhealth.windows(db, now)
        for w in current:
            if w["status"] != "REPORTING":
                continue
            rid = self.request_id
            self.request_id = (self.request_id + 1) % 2**32
            req = linkhealth.request_line(rid, w)
            self.pending[rid] = (w["node"], w, req, now)
            self.write((req + "\r\n").encode("ascii"))

    def disconnect(self):
        self.line.clear()
        self.heartbeat.disconnect()
        self.pending.clear()


def open_port(device):
    import termios
    import tty

    fd = os.open(device, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
    tty.setraw(fd, termios.TCSANOW)
    cfg = termios.tcgetattr(fd)
    cfg[2] &= ~(termios.CSTOPB | termios.PARENB | getattr(termios, "CRTSCTS", 0))
    cfg[2] |= termios.CLOCAL | termios.CREAD | termios.CS8
    cfg[4] = cfg[5] = termios.B115200
    termios.tcsetattr(fd, termios.TCSANOW, cfg)
    termios.tcflush(fd, termios.TCIOFLUSH)
    return fd


def serve(device, host_factory, stop=lambda: False):
    fd = open_port(device)

    def write(data):
        view = memoryview(data)
        deadline = time.monotonic() + 1
        while view and time.monotonic() < deadline:
            try:
                view = view[os.write(fd, view):]
            except BlockingIOError:
                select.select([], [fd], [], 0.05)

    host = host_factory(write)
    try:
        while not stop():
            if select.select([fd], [], [], 0.2)[0]:
                data = os.read(fd, 512)
                if not data:
                    raise OSError("Serial device disconnected")
                host.feed(data)
            host.tick()
    finally:
        os.close(fd)
        host.disconnect()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("device", help="Verified NXP virtual serial device path")
    parser.add_argument("--period", type=float, default=10.0, help="Seconds between request rounds")
    parser.add_argument("--timeout", type=float, default=3.0, help="Seconds to wait for a reply")
    args = parser.parse_args()
    heartbeat_path().parent.mkdir(parents=True, exist_ok=True)

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    with heartbeat_path().with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            while True:
                try:
                    serve(args.device, lambda w: Host(w, args.period, args.timeout))
                except (OSError, __import__("termios").error) as exc:
                    print(f"NXP serial unavailable ({exc}). Retrying in 3 seconds.", flush=True)
                    time.sleep(3)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

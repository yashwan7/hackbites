"""Optional FRDM serial observer. Run one reader per gateway database."""

import argparse
import json
import os
import re
import select
import signal
import time
from datetime import UTC, datetime
from pathlib import Path

TIMEOUT = 5
MASK = 2**32 - 1


def path():
    db = Path(
        os.getenv("TRIARCH_DB", Path(__file__).resolve().parents[1] / "data/triarch.db")
    )
    return db.with_suffix(".heartbeat.json")


def save(seq, seen, active):
    target = path()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps({"sequence": seq, "seen": seen, "active": active}))
    tmp.replace(target)


def status():
    result = {
        "schema_version": 1,
        "source": "hardware",
        "status": "unavailable",
        "sequence": None,
        "last_seen_at": None,
        "stale_after_s": None,
    }
    try:
        record = json.loads(path().read_text())
        result["stale_after_s"] = TIMEOUT
        seq = record["sequence"]
        if type(seq) is not int or not 0 <= seq <= MASK:
            return result
        wall, mono = record["seen"]
        now, tick = time.time(), time.monotonic()
        stamp = datetime.fromtimestamp(wall, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        current = (
            record["active"] is True
            and 0 <= now - wall <= TIMEOUT
            and 0 <= tick - mono <= TIMEOUT
        )
        result.update(
            sequence=seq, last_seen_at=stamp, status="reporting" if current else "stale"
        )
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        pass
    return result


class Reader:
    def __init__(self):
        self.line = bytearray()
        self.previous = self.tick = None
        self.seq = self.seen = None
        if status()["sequence"] is not None:
            record = json.loads(path().read_text())
            self.seq, self.seen = record["sequence"], record["seen"]
        self.disconnect()

    def disconnect(self):
        self.line.clear()
        self.previous = self.tick = None
        save(self.seq, self.seen, False)

    def feed(self, chunk):
        for byte in chunk:
            if byte != 10:
                if len(self.line) < 64:
                    self.line.append(byte)
                continue
            match = re.fullmatch(rb"TRIARCH-NXP/1 ([0-9]{1,10})\r?", bytes(self.line))
            self.line.clear()
            if match and (seq := int(match[1])) <= MASK:
                self.observe(seq)

    def observe(self, seq):
        now = time.monotonic()
        if self.previous is None or now - self.tick > TIMEOUT:
            self.previous, self.tick = seq, now
        elif 0 < ((seq - self.previous) & MASK) < 2**31:
            self.previous, self.tick = seq, now
            self.seq, self.seen = seq, (time.time(), now)
            save(seq, self.seen, True)


def follow(device, reader):
    import termios
    import tty

    fd = os.open(device, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
    try:
        tty.setraw(fd, termios.TCSANOW)
        cfg = termios.tcgetattr(fd)
        cfg[2] &= ~(termios.CSTOPB | getattr(termios, "CRTSCTS", 0))
        cfg[2] |= termios.CLOCAL | termios.CREAD
        cfg[4] = cfg[5] = termios.B115200
        termios.tcsetattr(fd, termios.TCSANOW, cfg)
        termios.tcflush(fd, termios.TCIFLUSH)
        while True:
            if select.select([fd], [], [], 1)[0]:
                data = os.read(fd, 512)
                if not data:
                    raise OSError("Serial device disconnected")
                reader.feed(data)
    finally:
        os.close(fd)
        reader.disconnect()


def main():
    import fcntl
    import termios

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device", help="Explicit NXP virtual serial device path")
    device = parser.parse_args().device
    path().parent.mkdir(parents=True, exist_ok=True)

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    with path().with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        reader = Reader()
        try:
            while True:
                try:
                    follow(device, reader)
                except (OSError, termios.error) as exc:
                    print(
                        f"Serial reader unavailable ({exc}). Retrying in 3 seconds.",
                        flush=True,
                    )
                    time.sleep(3)
        except KeyboardInterrupt:
            reader.disconnect()


if __name__ == "__main__":
    main()

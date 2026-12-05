# NXP progress monitor

The existing FRDM SRAM bench program emits an unsigned counter about once per second. The gateway works with the monitor absent. The device console checks its status in Connections and tools.

After verifying the correct VCOM path and the board setup, run one observer on the same Linux or macOS host and with the same TRIARCH_DB setting as the gateway. Replace the path with the verified device. Stop with Ctrl+C.

```sh
.venv/bin/python -m backend.triarch_hub.continuity /path/to/verified-vcom
curl -fsS http://127.0.0.1:8000/api/continuity
```

The reader opens the named serial device read-only at 115200 8N1. It accepts TRIARCH-NXP/1 followed by one space and a decimal uint32. It handles fragmented lines, skips oversized or malformed lines and retries a lost port every three seconds. Only one observer may own the local state file.

Two advancing frames establish progress. A five-second timeout allows several missed one-second frames. Sequence comparison allows wrap and skipped frames across less than half the uint32 range. Repeated or backward frames cannot refresh the timestamp. After a timeout the reader establishes a new starting point, so a restarted board can recover. The stream has no boot identifier and cannot distinguish every restart from loss or wrap.

The reader atomically replaces one local observation beside the database. The API checks receipt age using wall and monotonic clocks, retains UTC history after disconnect and expires a dead reader. A backward clock that puts the observation in the future makes it stale. Protect the local state directory. The endpoint reports the sender's progress only.

**Physical acceptance pending** · Observe an increasing counter through the intended powered hub, stop the stream, check stale status and the retained time, then restore it and require renewed progress. Repeat after a gateway restart. Record the actual hardware and timestamps.

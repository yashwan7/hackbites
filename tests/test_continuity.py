from fastapi.testclient import TestClient

from backend.merge_engine.service import app
from backend.triarch_hub import continuity as c


def test_progress_and_loss(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "test.db"))
    with TestClient(app) as client:
        assert client.get("/api/continuity").json() == {
            "schema_version": 1,
            "source": "hardware",
            "status": "unavailable",
            "sequence": None,
            "last_seen_at": None,
            "stale_after_s": None,
        }
    clock = [100.0]

    class Clock:
        time = staticmethod(lambda: clock[0])
        monotonic = time

    monkeypatch.setattr(c, "time", Clock)
    reader = c.Reader()
    reader.feed(b"noise\nTRIARCH-NXP/1 4294967295\r\nTRIARCH-")
    assert c.status()["status"] == "unavailable"
    reader.feed(b"NXP/1 0\r\n")
    assert c.status()["sequence"] == 0 and c.status()["status"] == "reporting"
    clock[0] += 4
    reader.feed(
        b"x" * 80
        + b"TRIARCH-NXP/1 12\nTRIARCH-NXP/1 4294967296\nTRIARCH-NXP/1 0\nTRIARCH-NXP/1 4294967295\n"
    )
    clock[0] += 2
    assert c.status()["status"] == "stale"
    reader.feed(b"TRIARCH-NXP/1 2\nTRIARCH-NXP/1 8\n")
    assert c.status()["status"] == "reporting"
    reader.disconnect()
    assert c.status()["status"] == "stale"
    reader = c.Reader()
    assert c.status()["sequence"] == 8
    reader.feed(b"TRIARCH-NXP/1 0\n")
    assert c.status()["status"] == "stale"
    reader.feed(b"TRIARCH-NXP/1 1\n")
    assert c.status()["status"] == "reporting"
    clock[0] -= 10
    assert c.status()["status"] == "stale"

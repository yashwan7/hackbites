"""Historical MQTT scenario simulator; it does not model the current physical board allocation.

Use it to build and demo the software before the hardware works, and as the REFERENCE the
MQTT lab uses (topics, JSON, SOS signing and retry rules). Physical firmware follows the root integration guide.

Interactive:   python -m resq.sim
Scripted demo: python -m resq.sim --script demo
Self-test:     python -m resq.sim --script quick      (exit code 0 = ack received)

Replay demo: wait 30 s after the last SOS was acked, then type 'replay'.

Commands: n normal | g gas | f fire | o overload | d distress | i person in | x person out
          r warden reset | forge (bad-HMAC SOS) | replay (resend old SOS) | q quit
"""
import argparse
import json
import sys
import threading
import time

import paho.mqtt.client as mqtt

from resq import config, contract
from resq.score import escalation_level, health_score
from resq.security import hash_tag, sign_sos

OVERLOAD_AMPS = 1.5        # demo load is a 12 V DC fan/bulb drawing ~0.6 A
DISTRESS_SOUND = 85        # sound level 0-100 above which for 2 s = distress
SOS_RETRY_S = 5
ACTIONS = {
    1: ["exhaust fan ON", "OLED warning"],
    2: ["exhaust fan ON", "vent servo OPEN", "buzzer ON"],
    3: ["appliance power CUT", "vent servo OPEN", "exit door UNLOCKED", "buzzer ON"],
}


class Building:
    def __init__(self, bid: str):
        self.bid = bid
        self.lock = threading.Lock()
        self.mode = "normal"
        self.mode_since = time.time()
        self.inside = 0
        self.tags = [f"04A1B2C3{i:02X}" for i in range(1, 9)]
        self.present = []
        self.level = 0            # latched escalation level
        self.hazard = None
        self.loud_since = None
        self.seq = int(time.time()) % 100_000_000  # lab-only seed; not durable sequence storage
        self.pending = None       # SOS waiting for ack
        self.last_sent_packet = None
        self.acked = threading.Event()
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"resq-sim-{bid}")
        self.client.will_set(contract.t_status(bid, "esp1"), "offline", qos=1, retain=True)
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message

    # ---------- network ----------
    def _on_connect(self, c, u, flags, rc, props):
        c.subscribe(contract.T_ACK, qos=1)
        c.subscribe(contract.t_cmd(self.bid), qos=1)
        for node in contract.NODES:
            c.publish(contract.t_status(self.bid, node), "online", qos=1, retain=True)

    def _on_message(self, c, u, msg):
        try:
            data = json.loads(msg.payload)
        except json.JSONDecodeError:
            return
        if msg.topic == contract.T_ACK:
            with self.lock:
                if self.pending and data.get("sos_id") == self.pending["sos_id"]:
                    print(f"\n  [OLED] Help acknowledged: {data.get('hospital')} | ETA {data.get('eta_min')} min "
                          f"| units {data.get('responders')}")
                    self.pending = None
                    self.acked.set()
        elif data.get("cmd") == "reset":
            self.command("r")

    def pub(self, topic, payload, qos=0):
        self.client.publish(topic, json.dumps(payload), qos=qos)

    # ---------- sensors ----------
    def readings(self):
        now = time.time()
        k = min(1.0, (now - self.mode_since) / 5.0)  # 5 s ramp so the dashboard shows a curve
        # Fixed fixtures: only the documented scenario ramp changes the readings.
        r = {"mq135": 1.0, "mq3": 1.0, "temp": 27.0,
             "hum": 55.0, "sound": 30, "lux": 320, "flame": False, "amps": 0.6}
        m = self.mode
        if m == "gas":
            r["mq135"] += 1.6 * k
            r["mq3"] += 0.9 * k
        elif m == "fire":
            r.update(flame=k > 0.2, mq135=1.0 + 1.3 * k, temp=27 + 20 * k, lux=320 - 230 * k)
        elif m == "overload":
            r["amps"] = 0.6 + 1.6 * k
        elif m == "distress":
            r["sound"] = 95 if now - self.mode_since < 4 else r["sound"]
        return r

    # ---------- historical scenario logic (not current board firmware) ----------
    def tick(self):
        r = self.readings()
        now = time.time()
        score = health_score(r["mq135"], r["mq3"], r["temp"], r["flame"])
        overload = r["amps"] > OVERLOAD_AMPS
        if r["sound"] > DISTRESS_SOUND:
            self.loud_since = self.loud_since or now
        else:
            self.loud_since = None
        distress = bool(self.loud_since and now - self.loud_since >= 2)
        lvl = escalation_level(score, r["flame"], overload, distress)
        hazard = ("fire" if r["flame"] else "overload" if overload else "gas" if score < 70
                  else "distress" if distress else None)

        with self.lock:
            if self.level == 1 and lvl == 0:   # level 1 is not latched (contract section 3)
                self.level, self.hazard = 0, None
            raised = lvl > self.level
            if raised:
                self.level, self.hazard = lvl, hazard
            level = self.level
        relay_on = not (level >= 3 or (level >= 2 and self.hazard == "overload"))

        self.pub(contract.t_env(self.bid), {
            "mq135": round(r["mq135"], 2), "mq3": round(r["mq3"], 2), "temp": round(r["temp"], 1),
            "hum": round(r["hum"], 1), "sound": round(r["sound"]), "lux": round(r["lux"]),
            "flame": r["flame"], "score": score, "level": level, "relay_on": relay_on, "ts": int(now)})
        self.pub(contract.t_power(self.bid), {"amps": round(r["amps"], 2), "overload": overload, "ts": int(now)})
        if raised:
            self.pub(contract.t_alert(self.bid), {"hazard": hazard, "level": lvl,
                                                  "actions": ACTIONS.get(lvl, []), "ts": int(now)}, qos=1)
            print(f"\n  [SIMULATED FRDM] level {lvl} ({hazard}) -> {', '.join(ACTIONS.get(lvl, []))}")
            if lvl >= 2:
                self.new_sos(hazard, lvl, score)
        self.retry_sos()

    def new_sos(self, hazard, severity, score):
        with self.lock:
            self.seq += 1
            p = {"sos_id": f"{self.bid}-{self.seq}", "bid": self.bid, "lat": config.BUILDING_LAT,
                 "lon": config.BUILDING_LON, "hazard": hazard, "severity": severity, "score": score,
                 "inside": self.inside, "ts": int(time.time()), "seq": self.seq}
            p["hmac"] = sign_sos(p, config.SHARED_KEY)
            self.pending = {"sos_id": p["sos_id"], "packet": p, "last": 0}
            self.last_sent_packet = p
            self.acked.clear()

    def retry_sos(self):
        with self.lock:
            if not self.pending or time.time() - self.pending["last"] < SOS_RETRY_S:
                return
            self.pending["last"] = time.time()
            packet = self.pending["packet"]
        self.pub(contract.T_SOS, packet, qos=1)
        print(f"  [ESP32#1] SOS {packet['sos_id']} sent ({packet['hazard']}, severity {packet['severity']})")

    # ---------- commands ----------
    def command(self, cmd: str):
        cmd = cmd.strip().lower()
        modes = {"n": "normal", "g": "gas", "f": "fire", "o": "overload", "d": "distress"}
        if cmd in modes:
            self.mode, self.mode_since = modes[cmd], time.time()
            print(f"  scenario -> {self.mode}")
        elif cmd == "i" and len(self.present) < len(self.tags):
            tag = self.tags[len(self.present)]
            self.present.append(tag)
            self._people("in", tag)
        elif cmd == "x" and self.present:
            self._people("out", self.present.pop())
        elif cmd == "r":
            with self.lock:
                self.level, self.hazard, self.pending = 0, None, None
            self.mode, self.mode_since = "normal", time.time()
            self.pub(contract.t_alert(self.bid), {"hazard": "reset", "level": 0,
                                                  "actions": ["warden reset", "relay ON"], "ts": int(time.time())}, qos=1)
            print("  warden reset: latch cleared")
        elif cmd == "forge":
            p = dict(self.last_sent_packet or {"sos_id": f"{self.bid}-fake", "bid": self.bid, "lat": 0, "lon": 0,
                                               "hazard": "fire", "severity": 3, "score": 0, "inside": 0,
                                               "ts": int(time.time()), "seq": self.seq + 1000})
            p.update(seq=self.seq + 1000, sos_id=f"{self.bid}-forged", hmac="0" * 64)
            self.pub(contract.T_SOS, p, qos=1)
            print("  sent a FORGED SOS (bad HMAC): the city console must reject it")
        elif cmd == "replay":
            if self.last_sent_packet:
                # An attacker re-sends a captured packet byte for byte. Once the real exchange has been
                # quiet for longer than the console's replay window (30 s), it must be rejected.
                self.pub(contract.T_SOS, dict(self.last_sent_packet), qos=1)
                print("  re-sent a captured OLD SOS (exact copy): must be rejected as a replay")
            else:
                print("  nothing to replay yet")

    def _people(self, event, tag):
        self.inside = len(self.present)
        self.pub(contract.t_people(self.bid), {"inside": self.inside, "event": event,
                                               "tag_hash": hash_tag(tag, config.SHARED_KEY), "ts": int(time.time())},
                 qos=1)
        print(f"  RFID {event}: {self.inside} inside")

    def run(self, stop: threading.Event):
        self.client.connect(config.BROKER_HOST, config.BROKER_PORT, keepalive=15)
        self.client.loop_start()
        while not stop.is_set():
            self.tick()
            stop.wait(1.0)
        for node in contract.NODES:
            self.client.publish(contract.t_status(self.bid, node), "offline", qos=1, retain=True)
        time.sleep(0.3)
        self.client.loop_stop()
        self.client.disconnect()


def main():
    ap = argparse.ArgumentParser(description="REsq-mesh building simulator")
    ap.add_argument("--script", choices=["demo", "quick"], help="run a timed scenario instead of interactive")
    args = ap.parse_args()
    b = Building(config.BUILDING_ID)
    stop = threading.Event()
    th = threading.Thread(target=b.run, args=(stop,), daemon=True)
    th.start()
    time.sleep(1.5)

    if args.script == "quick":
        for _ in range(3):
            b.command("i")
        b.command("f")
        ok = b.acked.wait(25)
        if ok:
            b.command("forge")
            time.sleep(config.REPLAY_WINDOW_S + 1.5)  # let the real exchange go quiet first
            b.command("replay")
            time.sleep(1)
        stop.set()
        th.join(3)
        print("QUICK TEST:", "PASS (ack received)" if ok else "FAIL (no ack)")
        sys.exit(0 if ok else 1)

    if args.script == "demo":
        steps = [(0, "i"), (1, "i"), (2, "i"), (3, "i"), (15, "g"), (40, "r"), (45, "f"), (75, "r"), (80, "o"),
                 (100, "r"), (105, "forge"), (140, "replay")]
        t0 = time.time()
        for at, cmd in steps:
            time.sleep(max(0, t0 + at - time.time()))
            b.command(cmd)
        time.sleep(5)
        stop.set()
        th.join(3)
        return

    print(__doc__)
    try:
        for line in sys.stdin:
            if line.strip().lower() == "q":
                break
            b.command(line)
    except KeyboardInterrupt:
        pass
    stop.set()
    th.join(3)


if __name__ == "__main__":
    main()

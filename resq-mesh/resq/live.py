"""Small helpers shared by the gateway and the city console: MQTT client + WebSocket fan-out."""
import asyncio
import json
import logging
import sqlite3
import threading
import time

import paho.mqtt.client as mqtt
from fastapi import WebSocket

log = logging.getLogger("resq")


class Hub:
    """Pushes JSON events from the MQTT thread to every connected browser."""

    def __init__(self):
        self.loop = None
        self.clients = set()

    def bind(self, loop):
        self.loop = loop

    async def serve(self, ws: WebSocket, hello: dict):
        await ws.accept()
        queue = asyncio.Queue(maxsize=500)
        self.clients.add(queue)

        async def sender():
            await ws.send_text(json.dumps({"type": "hello", "data": hello}))
            while True:
                await ws.send_text(await queue.get())

        async def receiver():  # returns as soon as the browser goes away
            while True:
                await ws.receive_text()

        tasks = [asyncio.create_task(sender()), asyncio.create_task(receiver())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            self.clients.discard(queue)

    def publish(self, kind: str, data):
        """Thread-safe: may be called from the paho MQTT thread."""
        if self.loop is None:
            return
        text = json.dumps({"type": kind, "data": data})

        def push():
            for q in list(self.clients):
                if q.full():
                    try:
                        q.get_nowait()  # drop oldest for a slow browser
                    except asyncio.QueueEmpty:
                        pass
                q.put_nowait(text)

        self.loop.call_soon_threadsafe(push)


class EventStore:
    """Append-only SQLite log of every message (for history and the judges' 'show me the data')."""

    def __init__(self, path: str):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute(
                "CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, received_at REAL, topic TEXT, payload TEXT)")
            self.db.execute("CREATE INDEX IF NOT EXISTS ix_events_t ON events(received_at)")
            self.db.commit()

    def add(self, topic: str, payload):
        with self.lock:
            self.db.execute("INSERT INTO events(received_at, topic, payload) VALUES (?,?,?)",
                            (time.time(), topic, json.dumps(payload)))
            self.db.commit()

    def recent(self, limit: int = 100, topic_like: str = "%"):
        with self.lock:
            rows = self.db.execute(
                "SELECT received_at, topic, payload FROM events WHERE topic LIKE ? ORDER BY id DESC LIMIT ?",
                (topic_like, limit)).fetchall()
        return [{"received_at": r[0], "topic": r[1], "payload": json.loads(r[2])} for r in rows]


def make_client(client_id: str, host: str, port: int, subscriptions, on_json, status_topic=None):
    """Connects, auto-reconnects and re-subscribes. on_json(topic, dict_or_str) runs in paho's thread."""
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id, clean_session=True)
    if status_topic:
        client.will_set(status_topic, "offline", qos=1, retain=True)

    def on_connect(c, userdata, flags, reason_code, properties):
        if reason_code.is_failure:
            log.warning("MQTT connect failed: %s", reason_code)
            return
        log.info("MQTT connected to %s:%s", host, port)
        for topic in subscriptions:
            c.subscribe(topic, qos=1)
        if status_topic:
            c.publish(status_topic, "online", qos=1, retain=True)

    def on_message(c, userdata, msg):
        raw = msg.payload.decode("utf-8", errors="replace").strip()
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            data = raw
        try:
            on_json(msg.topic, data)
        except Exception:
            log.exception("handler failed for %s", msg.topic)

    client.on_connect = on_connect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=5)
    client.connect_async(host, port, keepalive=15)
    client.loop_start()
    return client

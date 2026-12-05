"""All runtime settings come from environment variables, so nothing is hard-coded per laptop."""
import os


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


BROKER_HOST = _env("RESQ_BROKER", "127.0.0.1")
BROKER_PORT = int(_env("RESQ_BROKER_PORT", "1883"))
# Shared HMAC key. MUST be identical on every ESP32 and on the city console.
# Change it before the demo; never commit the real key.
SHARED_KEY = _env("RESQ_KEY", "hackbites-dev-key-change-me").encode()
BUILDING_ID = _env("RESQ_BUILDING", "b1")

# Registered building location (used when GPS has no fix). Placeholder values: set your own.
BUILDING_LAT = float(_env("RESQ_LAT", "12.92727"))
BUILDING_LON = float(_env("RESQ_LON", "77.52622"))

# The MQTT lab is separate from the integrated console on port 8000.
BIND_HOST = _env("RESQ_BIND_HOST", "127.0.0.1")
GATEWAY_PORT = int(_env("RESQ_GATEWAY_PORT", "8200"))
CITY_PORT = int(_env("RESQ_CITY_PORT", "8300"))
DATA_DIR = _env("RESQ_DATA_DIR", os.path.join(os.path.expanduser("~"), ".resq-lab"))

OLLAMA_URL = _env("RESQ_OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = _env("RESQ_OLLAMA_MODEL", "llama3.2:1b")
OLLAMA_TIMEOUT = float(_env("RESQ_OLLAMA_TIMEOUT", "8"))

# Host pinged to decide the "Internet: ONLINE/OFFLINE" pill.
INTERNET_PROBE_HOST = _env("RESQ_PROBE_HOST", "1.1.1.1")
INTERNET_PROBE_PORT = int(_env("RESQ_PROBE_PORT", "53"))

# A copy of an already-seen SOS arriving after this many quiet seconds is treated as a replay attack.
REPLAY_WINDOW_S = float(_env("RESQ_REPLAY_WINDOW", "30"))

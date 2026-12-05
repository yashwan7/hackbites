import os
import secrets
from pathlib import Path
import hmac
import hashlib
import json
from typing import Dict, Any, Tuple

def gateway_key():
    configured = os.getenv("TRIARCH_CAPSULE_KEY")
    if configured:
        return configured
    # Vercel's deployed bundle is read-only. Keep the demo fallback in the
    # platform's writable temporary directory; production deployments should
    # set TRIARCH_CAPSULE_KEY so signatures remain stable across instances.
    configured_folder = os.getenv("TRIARCH_STATE_DIR")
    folder = Path(configured_folder) if configured_folder else Path("/tmp/.triarch")
    try:
        folder.mkdir(mode=0o700, exist_ok=True)
    except OSError:
        # Last-resort in-memory key for read-only or unusual runtimes.
        return secrets.token_hex(32)
    path = folder / "capsule.key"
    if not path.exists():
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
            out.write(secrets.token_hex(32))
    return path.read_text().strip()


DEFAULT_SECRET_KEY = gateway_key()

def serialize_for_signature(data: Dict[str, Any]) -> bytes:
    """
    Deterministically serialize capsule data excluding the hmac signature and verification status.
    """
    clean_dict = {k: v for k, v in data.items() if k not in ("hmac_signature", "verification_status")}
    serialized_str = json.dumps(clean_dict, sort_keys=True, separators=(',', ':'))
    return serialized_str.encode('utf-8')

def sign_capsule(capsule_dict: Dict[str, Any], secret_key: str = DEFAULT_SECRET_KEY) -> Dict[str, Any]:
    """
    Compute HMAC-SHA256 and append signature.
    """
    payload_bytes = serialize_for_signature(capsule_dict)
    signature = hmac.new(secret_key.encode('utf-8'), payload_bytes, hashlib.sha256).hexdigest()
    capsule_copy = dict(capsule_dict)
    capsule_copy["hmac_signature"] = signature
    capsule_copy["verification_status"] = "VERIFIED"
    return capsule_copy

def verify_capsule(capsule_dict: Dict[str, Any], secret_key: str = DEFAULT_SECRET_KEY) -> Tuple[str, bool]:
    """
    Verify HMAC-SHA256 signature against payload.
    Returns ('VERIFIED' | 'TAMPERED', is_valid)
    """
    expected_sig = capsule_dict.get("hmac_signature")
    if not expected_sig:
        return "UNVERIFIED", False

    payload_bytes = serialize_for_signature(capsule_dict)
    computed_sig = hmac.new(secret_key.encode('utf-8'), payload_bytes, hashlib.sha256).hexdigest()

    if hmac.compare_digest(computed_sig, expected_sig):
        return "VERIFIED", True
    else:
        return "TAMPERED", False

import base64
import json
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
    PublicFormat,
)
from pywebpush import webpush, WebPushException

from config import DATA_DIR, VAPID_CLAIMS_SUB
from database import db_session, get_setting, set_setting

VAPID_PRIVATE_PEM_PATH = DATA_DIR / "vapid_private.pem"


def ensure_vapid_keys() -> str:
    """Generates and persists free VAPID keys for iOS/Android/Desktop Web Push."""
    pub_key = get_setting("vapid_public_key")
    if pub_key and VAPID_PRIVATE_PEM_PATH.exists():
        return pub_key

    private_key = ec.generate_private_key(ec.SECP256R1())
    raw_pub = private_key.public_key().public_bytes(
        encoding=Encoding.X962,
        format=PublicFormat.UncompressedPoint,
    )
    pub_b64 = base64.urlsafe_b64encode(raw_pub).rstrip(b"=").decode("utf-8")
    priv_pem = private_key.private_bytes(
        encoding=Encoding.PEM,
        format=PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=NoEncryption(),
    )
    VAPID_PRIVATE_PEM_PATH.write_bytes(priv_pem)

    set_setting("vapid_public_key", pub_b64)
    return pub_b64


def save_subscription(endpoint: str, p256dh: str, auth: str, device_name: str = "iPhone") -> None:
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO push_subscriptions (endpoint, p256dh, auth, device_name)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET
                p256dh = excluded.p256dh,
                auth = excluded.auth,
                device_name = excluded.device_name
            """,
            (endpoint, p256dh, auth, device_name),
        )


def remove_subscription(endpoint: str) -> None:
    with db_session() as conn:
        conn.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))


def send_push_to_all(title: str, body: str, url: str = "/", tag: str = "luminavault") -> dict:
    ensure_vapid_keys()
    with db_session() as conn:
        subs = conn.execute("SELECT endpoint, p256dh, auth FROM push_subscriptions").fetchall()

    sent = 0
    removed = 0
    payload = json.dumps({"title": title, "body": body, "url": url, "tag": tag})

    for sub in subs:
        sub_info = {
            "endpoint": sub["endpoint"],
            "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
        }
        try:
            webpush(
                subscription_info=sub_info,
                data=payload,
                vapid_private_key=str(VAPID_PRIVATE_PEM_PATH),
                vapid_claims={"sub": VAPID_CLAIMS_SUB},
                ttl=3600,
            )
            sent += 1
        except WebPushException as exc:
            status = getattr(getattr(exc, "response", None), "status_code", None)
            if status in (404, 410):
                remove_subscription(sub["endpoint"])
                removed += 1
        except Exception:
            pass

    return {"sent": sent, "removed": removed}
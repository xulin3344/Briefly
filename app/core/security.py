"""
Security utilities:
- Encrypted API key storage (AES/Fernet with per-value random salt, backward compatible with enc_v2 & enc:)
- Password hashing (PBKDF2-HMAC-SHA256)
- JWT Access & Refresh tokens (PyJWT)
- HMAC-SHA256 URL signing for Image/Media Proxy
"""

import base64
import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

from app.config import settings


def _get_master_secret() -> str:
    """Resolve encryption secret from env or settings (handles .env-only deployments)."""
    return (
        os.environ.get("ENCRYPTION_KEY")
        or settings.ENCRYPTION_KEY
        or os.environ.get("SECRET_KEY")
        or settings.SECRET_KEY
    )


def _derive_fernet_key(secret: str, salt: bytes) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=100000,
    )
    return base64.urlsafe_b64encode(kdf.derive(secret.encode("utf-8")))


def get_encryption_key(salt: bytes = b"briefly_salt") -> bytes:
    """Derive 32-byte URL-safe Base64 Fernet key."""
    return _derive_fernet_key(_get_master_secret(), salt)


def _get_fernet(salt: bytes = b"briefly_salt") -> Fernet:
    return Fernet(get_encryption_key(salt))


def encrypt_api_key(api_key: str) -> str:
    """
    Encrypt an API key using Fernet with a per-ciphertext random 16-byte salt.
    Format: enc_v2:s1:<b64_salt>:<b64_token> (keeps enc_v2: prefix compatibility).
    """
    if not api_key:
        return ""
    try:
        salt = secrets.token_bytes(16)
        fernet = _get_fernet(salt)
        encrypted = fernet.encrypt(api_key.encode("utf-8"))
        salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
        token_b64 = base64.urlsafe_b64encode(encrypted).decode("ascii")
        return f"enc_v2:s1:{salt_b64}:{token_b64}"
    except Exception:
        return ""


def decrypt_api_key(encrypted_key: str) -> str:
    """Decrypt enc_v2:s1 (salted), legacy enc_v2 (fixed salt), legacy enc: (XOR), or plaintext."""
    if not encrypted_key:
        return ""

    if not encrypted_key.startswith("enc"):
        return encrypted_key

    try:
        if encrypted_key.startswith("enc_v2:s1:"):
            parts = encrypted_key.split(":", 3)
            if len(parts) != 4:
                return ""
            salt = base64.urlsafe_b64decode(parts[2].encode("ascii"))
            encrypted = base64.urlsafe_b64decode(parts[3].encode("ascii"))
            return _get_fernet(salt).decrypt(encrypted).decode("utf-8")

        if encrypted_key.startswith("enc_v2:"):
            encoded = encrypted_key[7:]
            encrypted = base64.b64decode(encoded.encode("utf-8"))
            return _get_fernet(b"briefly_salt").decrypt(encrypted).decode("utf-8")

        if encrypted_key.startswith("enc:"):
            return _decrypt_legacy_xor(encrypted_key)

        return encrypted_key
    except Exception:
        return ""


def _decrypt_legacy_xor(encrypted_key: str) -> str:
    try:
        secret = os.environ.get("SECRET_KEY") or settings.SECRET_KEY
        key = hashlib.sha256(secret.encode()).digest()
        encoded = encrypted_key[4:]
        encrypted = base64.b64decode(encoded.encode("utf-8"))
        key_repeated = (key * ((len(encrypted) // len(key)) + 1))[: len(encrypted)]
        decrypted = bytes(a ^ b for a, b in zip(encrypted, key_repeated))
        return decrypted.decode("utf-8")
    except Exception:
        return ""


def is_encrypted(value: str) -> bool:
    if not value:
        return False
    return value.startswith("enc:") or value.startswith("enc_v2:")


def mask_api_key(api_key: str, visible_chars: int = 4) -> str:
    if not api_key:
        return ""
    if len(api_key) <= visible_chars * 2:
        return "*" * len(api_key)
    return f"{api_key[:visible_chars]}...{api_key[-visible_chars:]}"


# ============ Password Hashing (PBKDF2-HMAC-SHA256) ============

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    iterations = 260000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${salt.hex()}${digest.hex()}"


def verify_password(password: str, password_hash: str) -> bool:
    if not password or not password_hash:
        return False
    try:
        algo, iter_str, salt_hex, hash_hex = password_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return secrets.compare_digest(actual, expected)
    except Exception:
        return False


# ============ JWT Token Management ============

def _get_jwt_secret() -> bytes:
    raw = (os.environ.get("SECRET_KEY") or settings.SECRET_KEY).encode("utf-8")
    return raw if len(raw) >= 32 else hashlib.sha256(raw).digest()


def create_access_token(user_id: int, role: str = "user", extra: Optional[dict[str, Any]] = None) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "role": role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, _get_jwt_secret(), algorithm="HS256")


def create_refresh_token(user_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "type": "refresh",
        "jti": secrets.token_hex(16),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)).timestamp()),
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm="HS256")


def decode_token(token: str, expected_type: Optional[str] = None) -> Optional[dict[str, Any]]:
    try:
        payload = jwt.decode(token, _get_jwt_secret(), algorithms=["HS256"])
        if expected_type and payload.get("type") != expected_type:
            return None
        return payload
    except jwt.PyJWTError:
        return None


# ============ Image Proxy URL Signing ============

def sign_proxy_url(target_url: str) -> str:
    key = _get_jwt_secret()
    return hmac.new(key, target_url.encode("utf-8"), hashlib.sha256).hexdigest()[:24]


def verify_proxy_signature(target_url: str, sig: str) -> bool:
    if not target_url or not sig:
        return False
    expected = sign_proxy_url(target_url)
    return secrets.compare_digest(expected, sig)

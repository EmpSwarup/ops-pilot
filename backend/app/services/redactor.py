import re
from dataclasses import dataclass
from typing import Any

_CONN_STRING_RE = re.compile(
    r"(?i)\b(?:postgres(?:ql)?(?:\+[a-z0-9_]+)?|mysql(?:\+[a-z0-9_]+)?|"
    r"redis(?:s)?|mongodb(?:\+srv)?)://[^\s\"'<>]*:[^\s\"'<>@]*@[^\s\"'<>]+"
)
_BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b")
_API_KEY_RE = re.compile(
    r"\b(?:AKIA[0-9A-Z]{16}"
    r"|sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}"
    r"|AIza[0-9A-Za-z_-]{20,}"
    r"|op_live_[A-Za-z0-9_-]{8,}"
    r"|gh[po]_[A-Za-z0-9]{20,}"
    r"|xox[baprs]-[A-Za-z0-9-]{10,})\b"
)
_KV_SECRET_RE = re.compile(
    r"(?i)\b(password|passwd|secret|api[_-]?key|token)(\s*[=:]\s*)"
    r"(?!\[REDACTED_)(?:\"[^\"\r\n]*\"|'[^'\r\n]*'|[^\s,;}\]]+)"
)
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")

_TEXT_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (_CONN_STRING_RE, "[REDACTED_CONN_STRING]"),
    (_BEARER_RE, "[REDACTED_TOKEN]"),
    (_JWT_RE, "[REDACTED_TOKEN]"),
    (_API_KEY_RE, "[REDACTED_API_KEY]"),
    (_KV_SECRET_RE, r"\1\2[REDACTED_SECRET]"),
    (_EMAIL_RE, "[REDACTED_EMAIL]"),
)

_SENSITIVE_KEY_EXACT = frozenset(
    {"authorization", "cookie", "set-cookie", "x-api-key", "password", "passwd", "token", "secret"}
)
_SENSITIVE_KEY_FRAGMENTS = (
    "authorization",
    "cookie",
    "x-api-key",
    "api_key",
    "api-key",
    "password",
    "passwd",
    "secret",
    "token",
)
_SAFE_KEYS = frozenset({"token_type"})


def _placeholder_for_key(key: str) -> str | None:
    lowered = key.lower()
    if lowered in _SAFE_KEYS:
        return None
    if lowered in _SENSITIVE_KEY_EXACT or any(f in lowered for f in _SENSITIVE_KEY_FRAGMENTS):
        if "api" in lowered and "key" in lowered:
            return "[REDACTED_API_KEY]"
        if "authorization" in lowered or "token" in lowered:
            return "[REDACTED_TOKEN]"
        return "[REDACTED_SECRET]"
    return None


@dataclass(slots=True)
class RedactedPayload:
    message: str
    stack_trace: str | None
    raw_log: str | None
    request_context: dict[str, Any]
    tags: dict[str, Any]
    redaction_count: int


class RedactionService:
    @staticmethod
    def redact_text(text: str) -> tuple[str, int]:
        if not text:
            return text, 0
        total = 0
        current = text
        for pattern, replacement in _TEXT_RULES:
            current, count = pattern.subn(replacement, current)
            total += count
        return current, total

    @classmethod
    def redact_structure(cls, value: Any) -> tuple[Any, int]:
        if isinstance(value, str):
            return cls.redact_text(value)
        if isinstance(value, list):
            items = []
            total = 0
            for item in value:
                redacted, count = cls.redact_structure(item)
                items.append(redacted)
                total += count
            return items, total
        if isinstance(value, dict):
            result: dict[str, Any] = {}
            total = 0
            for k, v in value.items():
                key_str = str(k)
                placeholder = _placeholder_for_key(key_str)
                if placeholder is not None:
                    result[key_str] = placeholder
                    total += 1
                else:
                    redacted, count = cls.redact_structure(v)
                    result[key_str] = redacted
                    total += count
            return result, total
        return value, 0

    @classmethod
    def redact_payload(
        cls,
        *,
        message: str,
        stack_trace: str | None = None,
        raw_log: str | None = None,
        request_context: dict[str, Any] | None = None,
        tags: dict[str, Any] | None = None,
    ) -> RedactedPayload:
        total = 0

        redacted_msg, c = cls.redact_text(message)
        total += c

        redacted_stack: str | None = None
        if stack_trace is not None:
            redacted_stack, c = cls.redact_text(stack_trace)
            total += c

        redacted_log: str | None = None
        if raw_log is not None:
            redacted_log, c = cls.redact_text(raw_log)
            total += c

        redacted_ctx, c = cls.redact_structure(request_context or {})
        total += c

        redacted_tags, c = cls.redact_structure(tags or {})
        total += c

        return RedactedPayload(
            message=redacted_msg,
            stack_trace=redacted_stack,
            raw_log=redacted_log,
            request_context=redacted_ctx,
            tags=redacted_tags,
            redaction_count=total,
        )

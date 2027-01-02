import hashlib
import re
from uuid import UUID

_UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b",
    re.IGNORECASE,
)
_ISO_TS_RE = re.compile(
    r"\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b"
)
_HEX_RE = re.compile(r"\b0x[0-9a-fA-F]+\b")
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
_NUM_RE = re.compile(r"\b\d+\b")
_WHITESPACE_RE = re.compile(r"\s+")

_PY_FRAME_RE = re.compile(r'File "([^"]+)", line \d+, in ([^\s\r\n]+)')
_JS_FRAME_RE = re.compile(
    r"\bat\s+(?:([^\s(]+)\s+\()?([^\s():]+?\.[cm]?[jt]sx?):\d+:\d+\)?"
)
_GO_FRAME_RE = re.compile(r"([^\s():]+\.go):\d+")

_LIB_PATH_MARKERS = (
    "site-packages",
    "dist-packages",
    "/usr/lib/python",
    "/usr/local/lib/python",
    "/lib/python",
    "node_modules",
    "<frozen ",
    "internal/",
    "/usr/local/go/src/",
)


def _is_library_path(path: str) -> bool:
    lowered = path.lower().replace("\\", "/")
    return any(marker in lowered for marker in _LIB_PATH_MARKERS)


def _normalize_path(path: str) -> str:
    parts = [p for p in path.replace("\\", "/").split("/") if p]
    return "/".join(parts[-3:]) if len(parts) > 3 else "/".join(parts)


class FingerprintService:
    @staticmethod
    def normalize_message(message: str) -> str:
        text = _UUID_RE.sub("<UUID>", message)
        text = _ISO_TS_RE.sub("<TIMESTAMP>", text)
        text = _HEX_RE.sub("<HEX>", text)
        text = _IPV4_RE.sub("<IP>", text)
        text = _NUM_RE.sub("<NUM>", text)
        return _WHITESPACE_RE.sub(" ", text).strip()

    @staticmethod
    def extract_frames(stack_trace: str | None) -> list[str]:
        if not stack_trace:
            return []

        py_matches = _PY_FRAME_RE.findall(stack_trace)
        if py_matches:
            in_app = [(p, fn) for p, fn in py_matches if not _is_library_path(p)]
            chosen = (in_app or py_matches)[-3:]
            return [f"{_normalize_path(p)}:{fn}" for p, fn in chosen]

        js_matches = _JS_FRAME_RE.findall(stack_trace)
        if js_matches:
            frames = [(p, fn or "<anonymous>") for fn, p in js_matches]
            in_app = [(p, fn) for p, fn in frames if not _is_library_path(p)]
            chosen = (in_app or frames)[:3]
            return [f"{_normalize_path(p)}:{fn}" for p, fn in chosen]

        go_matches = _GO_FRAME_RE.findall(stack_trace)
        if go_matches:
            in_app = [p for p in go_matches if not _is_library_path(p)]
            chosen = (in_app or go_matches)[:3]
            return [_normalize_path(p) for p in chosen]

        return []

    @classmethod
    def compute_fingerprint(
        cls,
        *,
        project_id: UUID,
        service_name: str,
        error_type: str,
        message: str,
        stack_trace: str | None = None,
    ) -> str:
        frames = cls.extract_frames(stack_trace)
        signature = "|".join(frames) if frames else cls.normalize_message(message)
        raw = f"{project_id}:{service_name.strip().lower()}:{error_type.strip()}:{signature}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

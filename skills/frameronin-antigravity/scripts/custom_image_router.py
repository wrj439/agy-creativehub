#!/usr/bin/env python3
"""Portable multi-tier image generation router for FrameRonin / agy-art-studio.

Priority chain (configurable via env or ~/.art-studio/frameronin.json):
  1. gemini-web (local http://127.0.0.1:8083 gemini-image)
  2. custom-gemini / openai-images (optional user-configured endpoints)
  3. custom-chat (optional OpenAI-compatible chat/completions endpoint)
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import mimetypes
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from PIL import Image


def _get_data_root() -> Path:
    raw = os.environ.get("AGY_ART_STUDIO_DATA") or os.environ.get("PORTABLE_DATA_DIR") or ""
    return Path(raw).expanduser() if raw.strip() else Path.home() / ".art-studio"


KERNEL_ENV_PATH = _get_data_root() / "gemini-web" / "kernel.env"
ROUTER_CONFIG_PATH = _get_data_root() / "frameronin.json"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash-image"
DEFAULT_IMAGES_MODEL = "gpt-image-1"


def load_router_config() -> dict[str, str]:
    """Load custom image endpoint configuration from ~/.art-studio/frameronin.json and env."""
    cfg: dict[str, str] = {
        "gemini_web_url": "http://127.0.0.1:8083",
        "base_url": "",
        "api_key": "",
        "gemini_model": DEFAULT_GEMINI_MODEL,
        "images_model": DEFAULT_IMAGES_MODEL,
        "chat_base_url": "",
        "chat_api_key": "",
        "chat_model": DEFAULT_GEMINI_MODEL,
    }
    if ROUTER_CONFIG_PATH.exists():
        try:
            data = json.loads(ROUTER_CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                for key in tuple(cfg.keys()):
                    val = str(data.get(key) or "").strip()
                    if val:
                        cfg[key] = val
        except Exception:
            pass
    env_map = {
        "gemini_web_url": "GEMINI_WEB_BASE_URL",
        "base_url": "CUSTOM_IMAGE_API_BASE",
        "api_key": "CUSTOM_IMAGE_API_KEY",
        "gemini_model": "CUSTOM_GEMINI_IMAGE_MODEL",
        "images_model": "CUSTOM_IMAGES_MODEL",
        "chat_base_url": "CUSTOM_CHAT_API_BASE",
        "chat_api_key": "CUSTOM_CHAT_API_KEY",
        "chat_model": "CUSTOM_CHAT_IMAGE_MODEL",
    }
    for key, env_name in env_map.items():
        val = os.environ.get(env_name, "").strip()
        if val:
            cfg[key] = val
    for k in ("gemini_web_url", "base_url", "chat_base_url"):
        cfg[k] = cfg[k].rstrip("/")
    return cfg


def load_gemini_web_key() -> str:
    """Read Gemini Web kernel API key from env or ~/.art-studio/gemini-web/kernel.env."""
    for env_name in ("GEMINI_WEB_API_KEY", "KERNEL_API_KEY"):
        val = os.environ.get(env_name, "").strip()
        if val:
            return val
    if not KERNEL_ENV_PATH.exists():
        return ""
    for line in KERNEL_ENV_PATH.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k.strip() in ("API_KEY", "GEMINI_WEB_API_KEY", "KERNEL_API_KEY"):
            return v.strip().strip('"').strip("'")
    return ""


def _read_image_b64(path: Path) -> tuple[str, str]:
    mime, _ = mimetypes.guess_type(str(path))
    if not mime or not mime.startswith("image/"):
        mime = "image/png"
    raw = path.read_bytes()
    return mime, base64.b64encode(raw).decode("ascii")


def _http_json(
    url: str,
    payload: dict[str, Any],
    headers: dict[str, str],
    timeout: int = 150,
) -> dict[str, Any]:
    req_headers = {"User-Agent": "agy-art-studio/1.4", **headers}
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=req_headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            text = resp.read().decode("utf-8", errors="replace")
            return json.loads(text)
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {exc.code} from {url}: {err_body}") from exc


def _save_png_bytes(raw_bytes: bytes, out_path: Path) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img = Image.open(io.BytesIO(raw_bytes))
    img.save(out_path, format="PNG")
    return out_path


def _extract_from_chat_completion(data: dict[str, Any], timeout: int = 60) -> bytes:
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("No choices in chat completion response")
    msg = choices[0].get("message") or {}
    images_field = msg.get("images") or []
    for item in images_field:
        if isinstance(item, dict):
            url_val = (item.get("image_url") or {}).get("url") or item.get("url") or ""
            b64_val = item.get("b64_json") or ""
            if b64_val:
                return base64.b64decode(b64_val)
            if url_val.startswith("data:image/"):
                _, b64_part = url_val.split(",", 1)
                return base64.b64decode(b64_part)
            if url_val.startswith("http"):
                with urllib.request.urlopen(url_val, timeout=timeout) as r:
                    return r.read()
    content = str(msg.get("content") or "")
    m_data = re.search(r"data:image/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\r\n]+)", content)
    if m_data:
        return base64.b64decode(m_data.group(1).replace("\r", "").replace("\n", ""))
    m_url = re.search(r"https?://[^\s)\"'>]+\.(?:png|jpg|jpeg|webp)", content, re.IGNORECASE)
    if m_url:
        with urllib.request.urlopen(m_url.group(0), timeout=timeout) as r:
            return r.read()
    raise RuntimeError(f"No image data found in response: {content[:240]}")


def call_gemini_web(prompt: str, refs: list[Path], timeout: int = 120) -> bytes:
    """Call local Gemini Web kernel (model=gemini-image)."""
    cfg = load_router_config()
    key = load_gemini_web_key()
    if not key:
        raise RuntimeError("Gemini Web kernel key missing")
    parts: list[dict[str, Any]] = []
    for ref in refs:
        mime, b64 = _read_image_b64(ref)
        parts.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
    parts.append({"type": "text", "text": prompt})
    payload = {
        "model": "gemini-image",
        "messages": [{"role": "user", "content": parts if refs else prompt}],
    }
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    data = _http_json(f"{cfg['gemini_web_url']}/v1/chat/completions", payload, headers, timeout=timeout)
    return _extract_from_chat_completion(data, timeout=timeout)


def call_custom_gemini(prompt: str, refs: list[Path], timeout: int = 120) -> bytes:
    """Call user-configured Gemini native :generateContent endpoint."""
    cfg = load_router_config()
    if not cfg["base_url"] or not cfg["api_key"]:
        raise RuntimeError("CUSTOM_IMAGE_API_BASE / CUSTOM_IMAGE_API_KEY not configured")
    parts: list[dict[str, Any]] = []
    for ref in refs:
        mime, b64 = _read_image_b64(ref)
        parts.append({"inline_data": {"mime_type": mime, "data": b64}})
    parts.append({"text": prompt})
    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"response_modalities": ["IMAGE", "TEXT"]},
    }
    url = f"{cfg['base_url']}/v1beta/models/{cfg['gemini_model']}:generateContent"
    headers = {"Authorization": f"Bearer {cfg['api_key']}", "Content-Type": "application/json"}
    data = _http_json(url, payload, headers, timeout=timeout)
    for cand in data.get("candidates") or []:
        c_parts = (cand.get("content") or {}).get("parts") or []
        for p in c_parts:
            inline = p.get("inlineData") or p.get("inline_data")
            if isinstance(inline, dict) and inline.get("data"):
                return base64.b64decode(inline["data"])
            text = str(p.get("text") or "")
            m = re.search(r"data:image/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\r\n]+)", text)
            if m:
                return base64.b64decode(m.group(1).replace("\r", "").replace("\n", ""))
    raise RuntimeError(f"No inline image returned by custom-gemini: {json.dumps(data)[:260]}")


def call_openai_images(prompt: str, transparent: bool = False, timeout: int = 120) -> bytes:
    """Call user-configured /v1/images/generations endpoint."""
    cfg = load_router_config()
    if not cfg["base_url"] or not cfg["api_key"]:
        raise RuntimeError("CUSTOM_IMAGE_API_BASE / CUSTOM_IMAGE_API_KEY not configured")
    url = f"{cfg['base_url']}/v1/images/generations"
    headers = {"Authorization": f"Bearer {cfg['api_key']}", "Content-Type": "application/json"}
    payload: dict[str, Any] = {
        "model": cfg["images_model"],
        "prompt": prompt,
        "n": 1,
        "output_format": "png",
        "response_format": "b64_json",
    }
    if transparent:
        payload["background"] = "transparent"
    try:
        data = _http_json(url, payload, headers, timeout=timeout)
    except RuntimeError as exc:
        if transparent and "HTTP 400" in str(exc):
            payload.pop("background", None)
            data = _http_json(url, payload, headers, timeout=timeout)
        else:
            raise
    items = data.get("data") or []
    if not items:
        raise RuntimeError(f"No data returned by openai-images: {json.dumps(data)[:240]}")
    first = items[0]
    if first.get("b64_json"):
        return base64.b64decode(first["b64_json"])
    if first.get("url"):
        with urllib.request.urlopen(first["url"], timeout=timeout) as r:
            return r.read()
    raise RuntimeError("Missing b64_json/url in openai-images response")


def call_custom_chat(prompt: str, refs: list[Path], timeout: int = 120) -> bytes:
    """Call user-configured OpenAI-compatible /v1/chat/completions image endpoint."""
    cfg = load_router_config()
    if not cfg["chat_base_url"]:
        raise RuntimeError("CUSTOM_CHAT_API_BASE not configured")
    parts: list[dict[str, Any]] = []
    for ref in refs:
        mime, b64 = _read_image_b64(ref)
        parts.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
    parts.append({"type": "text", "text": prompt})
    payload = {
        "model": cfg["chat_model"],
        "messages": [{"role": "user", "content": parts if refs else prompt}],
    }
    headers = {"Content-Type": "application/json"}
    if cfg["chat_api_key"]:
        headers["Authorization"] = f"Bearer {cfg['chat_api_key']}"
    data = _http_json(f"{cfg['chat_base_url']}/v1/chat/completions", payload, headers, timeout=timeout)
    return _extract_from_chat_completion(data, timeout=timeout)


def route_generate(
    prompt: str,
    out_path: Path,
    mode: str = "auto",
    refs: list[Path] | None = None,
    transparent: bool = False,
    timeout: int = 120,
) -> tuple[str, Path]:
    """Generate an image following configured priority and write PNG to out_path."""
    ref_list = refs or []
    if mode == "auto":
        if transparent and not ref_list:
            chain = ["openai-images", "gemini-web", "custom-gemini", "custom-chat"]
        else:
            chain = ["gemini-web", "custom-gemini", "custom-chat"]
    else:
        chain = [mode]

    errors: list[str] = []
    for backend in chain:
        try:
            if backend == "gemini-web":
                raw = call_gemini_web(prompt, ref_list, timeout=timeout)
            elif backend == "custom-gemini":
                raw = call_custom_gemini(prompt, ref_list, timeout=timeout)
            elif backend == "openai-images":
                raw = call_openai_images(prompt, transparent=transparent, timeout=timeout)
            elif backend == "custom-chat":
                raw = call_custom_chat(prompt, ref_list, timeout=timeout)
            else:
                raise ValueError(f"Unknown backend mode: {backend}")
            saved = _save_png_bytes(raw, out_path)
            return backend, saved
        except Exception as exc:
            errors.append(f"{backend}: {exc}")
    raise RuntimeError("All backends failed -> " + " | ".join(errors))


def check_status() -> dict[str, Any]:
    """Return masked connectivity and credential readiness status."""
    cfg = load_router_config()
    web_key = load_gemini_web_key()
    return {
        "gemini_web": {
            "url": f"{cfg['gemini_web_url']}/v1/chat/completions",
            "key_configured": bool(web_key),
        },
        "custom_image_api": {
            "base_url_configured": bool(cfg["base_url"]),
            "key_configured": bool(cfg["api_key"]),
            "config_file_exists": ROUTER_CONFIG_PATH.exists(),
            "gemini_model": cfg["gemini_model"],
            "images_model": cfg["images_model"],
        },
        "custom_chat_api": {
            "base_url_configured": bool(cfg["chat_base_url"]),
            "key_configured": bool(cfg["chat_api_key"]),
            "model": cfg["chat_model"],
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="FrameRonin portable image generation router")
    parser.add_argument("--check", action="store_true", help="Print masked router status and exit")
    parser.add_argument(
        "--mode",
        default="auto",
        choices=("auto", "gemini-web", "custom-gemini", "openai-images", "custom-chat"),
    )
    parser.add_argument("--prompt", default="", help="Generation prompt")
    parser.add_argument("--ref", action="append", default=[], help="Reference image path (repeatable)")
    parser.add_argument("--transparent", action="store_true", help="Request transparent background when supported")
    parser.add_argument("--out", default="", help="Output PNG path")
    parser.add_argument("--timeout", type=int, default=150, help="HTTP timeout in seconds")
    args = parser.parse_args()

    if args.check:
        print(json.dumps(check_status(), ensure_ascii=False, indent=2))
        return 0
    if not args.prompt or not args.out:
        parser.error("--prompt and --out are required unless --check is specified")

    refs = [Path(p) for p in args.ref]
    for ref in refs:
        if not ref.exists():
            raise FileNotFoundError(f"Reference image not found: {ref}")

    backend, saved = route_generate(
        prompt=args.prompt,
        out_path=Path(args.out),
        mode=args.mode,
        refs=refs,
        transparent=args.transparent,
        timeout=args.timeout,
    )
    with Image.open(saved) as im:
        info = {"backend": backend, "out": str(saved), "size": list(im.size), "mode": im.mode}
    print(json.dumps(info, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

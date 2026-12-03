#!/usr/bin/env python3
"""
Minimal READ-ONLY probe for the Xunji (训记) training API.

Sends exactly ONE request to POST https://trains.xunjiapp.cn/api_trains_for_llm_v2
and dumps the raw response so the format can be inspected before any parsing
logic is written.

- Key is read from env var XUNJI_TRAIN_KEY; it is never printed, and any
  accidental echo of it in the response/headers is redacted.
- HTTP redirects are refused (so the Authorization header can't leak elsewhere).
- gzip is detected by Content-Encoding OR the 1f 8b magic bytes and decoded.
- Success is NOT inferred from HTTP status; the body is always printed.
- Local rate-limit guard: refuses to re-query the same (datestr, full) pair
  within 15 s (30 s with --full). On "too frequent" it prints the server's
  message and exits; it never retries in a loop.

Python >= 3.8, stdlib only.

Usage:
  export XUNJI_TRAIN_KEY='...'            # do NOT put it in a file in the repo
  python3 scripts/probe_trains.py --date 2026-12-01
  python3 scripts/probe_trains.py --date 2026-12-01 --full --out /tmp/xunji_day.json
"""
import argparse
import datetime as dt
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.request
import zlib
from pathlib import Path

URL = "https://trains.xunjiapp.cn/api_trains_for_llm_v2"
STATE = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "xunji_probe_last.json"
SAFE_HEADERS = {"content-type", "content-encoding", "content-length", "date",
                "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code,
                                     f"redirect to {newurl} refused (would carry auth header)",
                                     headers, fp)


def redact(s: str, key: str) -> str:
    return s.replace(key, "<REDACTED_KEY>") if key else s


def decode_body(raw: bytes, encoding: str) -> bytes:
    enc = (encoding or "").lower()
    if raw[:2] == b"\x1f\x8b" or "gzip" in enc:
        try:
            return gzip.decompress(raw)
        except OSError as e:
            print(f"[warn] gzip decode failed: {e}; showing undecoded bytes", file=sys.stderr)
            return raw
    if "deflate" in enc:
        try:
            return zlib.decompress(raw)
        except zlib.error:
            return zlib.decompress(raw, -zlib.MAX_WBITS)
    return raw


def rate_guard(datestr: str, full: bool) -> None:
    gap = 30 if full else 15
    k = f"{datestr}|{int(full)}"
    try:
        last = json.loads(STATE.read_text()).get(k, 0)
    except (OSError, ValueError):
        last = 0
    wait = last + gap - time.time()
    if wait > 0:
        sys.exit(f"[rate-guard] same day queried {gap - wait:.0f}s ago; wait {wait:.0f}s more and rerun.")


def rate_mark(datestr: str, full: bool) -> None:
    try:
        d = json.loads(STATE.read_text())
    except (OSError, ValueError):
        d = {}
    d[f"{datestr}|{int(full)}"] = time.time()
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(d))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--date", default=dt.date.today().isoformat(),
                    help="datestr, YYYY-MM-DD (default: today)")
    ap.add_argument("--schema-version", default="train_open_api_v2",
                    help="schema_version sent verbatim (default: train_open_api_v2)")
    ap.add_argument("--schema-version-type", choices=["str", "int"], default="str",
                    help="send schema_version as JSON string or number (default: str)")
    ap.add_argument("--full", action="store_true", help="include_full_data=true (30 s rate limit)")
    ap.add_argument("--quiet", action="store_true", help="do not print the response body (for public CI logs)")
    ap.add_argument("--out", help="also write the decoded body to this file (keep it OUT of the repo)")
    a = ap.parse_args()

    key = os.environ.get("XUNJI_TRAIN_KEY", "").strip()
    if not key:
        sys.exit("XUNJI_TRAIN_KEY is not set.")

    sv = int(a.schema_version) if a.schema_version_type == "int" else a.schema_version
    payload = {"schema_version": sv, "datestr": a.date, "include_full_data": a.full}

    rate_guard(a.date, a.full)
    req = urllib.request.Request(
        URL, method="POST", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}",
                 "Content-Type": "application/json",
                 "Accept": "application/json",
                 "Accept-Encoding": "gzip",
                 "User-Agent": "mygymdash-probe/0.1"})
    opener = urllib.request.build_opener(NoRedirect)

    print(f"[req] POST {URL}", file=sys.stderr)
    print(f"[req] body = {json.dumps(payload, ensure_ascii=False)}", file=sys.stderr)
    rate_mark(a.date, a.full)  # mark before sending: a failed send still counts
    t0 = time.time()
    try:
        resp = opener.open(req, timeout=30)
        status, headers, raw = resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        status, headers, raw = e.code, e.headers, (e.read() if e.fp else b"")
    except urllib.error.URLError as e:
        sys.exit(f"[net] request failed before any response: {e.reason!r}")
    dtms = (time.time() - t0) * 1000

    print(f"[resp] HTTP {status}  ({dtms:.0f} ms, {len(raw)} bytes on wire)", file=sys.stderr)
    for h, v in (headers.items() if headers else []):
        if h.lower() in SAFE_HEADERS:
            print(f"[resp] {h}: {redact(v, key)}", file=sys.stderr)

    body = decode_body(raw, headers.get("Content-Encoding", "") if headers else "")
    text = body.decode("utf-8", errors="replace")
    try:
        obj = json.loads(text)
        text = json.dumps(obj, ensure_ascii=False, indent=2)
    except ValueError:
        obj = None
        print("[warn] body is not JSON; printing as text", file=sys.stderr)
    text = redact(text, key)

    if not a.quiet:
        print(text)
    if a.out:
        Path(a.out).write_text(text + "\n", encoding="utf-8")
        print(f"[out] wrote {a.out}", file=sys.stderr)

    # Heuristic verdict only; we do NOT require success === true.
    if isinstance(obj, dict) and obj.get("success") is False:
        msg = str(obj.get("res", ""))
        print(f"[verdict] server reported failure: code={obj.get('code')!r} field={obj.get('field')!r} res={msg!r}",
              file=sys.stderr)
        if "frequent" in msg.lower() or "频繁" in msg:
            print("[verdict] rate-limited: wait as the message says, then rerun ONCE. Not retrying.", file=sys.stderr)
        return 2
    if status != 200:
        print("[verdict] non-200 status; see body above", file=sys.stderr)
        return 3
    print("[verdict] no explicit failure flag; inspect `res` above", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())

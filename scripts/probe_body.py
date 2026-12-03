#!/usr/bin/env python3
"""
Minimal READ-ONLY probe for the Xunji (训记) body-data API (weight / bodyfat).

Sends exactly ONE request to POST https://api.xunjiapp.cn/open/body/query_gzip
and dumps the raw (gunzipped) response. Same safety properties as
probe_trains.py (which must sit next to this file): key only from env var
XUNJI_BODY_KEY, never printed, redirects refused, body always printed,
15 s local rate guard, no retry loop.

Usage:
  export XUNJI_BODY_KEY='...'      # the BODY-data key, not the training key
  python3 scripts/probe_body.py --start 2026-11-26 --end 2026-12-03 --out /tmp/xunji_body.json
  # if the server complains about schema_version, pass the doc's value:
  python3 scripts/probe_body.py --schema-version <value> ...
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from probe_trains import NoRedirect, SAFE_HEADERS, decode_body, rate_guard, rate_mark, redact  # noqa: E402

URL = "https://api.xunjiapp.cn/open/body/query_gzip"


def main() -> int:
    today = dt.date.today()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--start", default=(today - dt.timedelta(days=7)).isoformat(), help="start_date (default: 7 days ago)")
    ap.add_argument("--end", default=today.isoformat(), help="end_date (default: today)")
    ap.add_argument("--types", default="weight,bodyfat", help="comma-separated types (default: weight,bodyfat)")
    ap.add_argument("--limit", type=int, default=100)
    ap.add_argument("--schema-version", help="only sent if given; copy from the doc if the server asks for it")
    ap.add_argument("--quiet", action="store_true", help="do not print the response body (for public CI logs)")
    ap.add_argument("--out", help="also write the decoded body to this file (keep it OUT of the repo)")
    a = ap.parse_args()

    key = os.environ.get("XUNJI_BODY_KEY", "").strip()
    if not key:
        sys.exit("XUNJI_BODY_KEY is not set.")

    payload = {"start_date": a.start, "end_date": a.end,
               "types": [t for t in a.types.split(",") if t],
               "include_latest": True, "include_records": True,
               "limit": a.limit, "offset": 0}
    if a.schema_version:
        payload = {"schema_version": a.schema_version, **payload}

    rate_guard("body", False)
    req = urllib.request.Request(
        URL, method="POST", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json",
                 "Accept": "application/json", "Accept-Encoding": "gzip",
                 "User-Agent": "mygymdash-probe/0.1"})
    print(f"[req] POST {URL}", file=sys.stderr)
    print(f"[req] body = {json.dumps(payload, ensure_ascii=False)}", file=sys.stderr)
    rate_mark("body", False)
    t0 = time.time()
    try:
        resp = urllib.request.build_opener(NoRedirect).open(req, timeout=30)
        status, headers, raw = resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        status, headers, raw = e.code, e.headers, (e.read() if e.fp else b"")
    except urllib.error.URLError as e:
        sys.exit(f"[net] request failed before any response: {e.reason!r}")

    print(f"[resp] HTTP {status}  ({(time.time() - t0) * 1000:.0f} ms, {len(raw)} bytes on wire)", file=sys.stderr)
    for h, v in (headers.items() if headers else []):
        if h.lower() in SAFE_HEADERS:
            print(f"[resp] {h}: {redact(v, key)}", file=sys.stderr)

    text = decode_body(raw, headers.get("Content-Encoding", "") if headers else "").decode("utf-8", errors="replace")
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

    if isinstance(obj, dict) and obj.get("success") is False:
        print(f"[verdict] server reported failure: code={obj.get('code')!r} field={obj.get('field')!r} "
              f"res={obj.get('res')!r} retry_after_ms={obj.get('retry_after_ms')!r}. Not retrying.", file=sys.stderr)
        return 2
    if status != 200:
        print("[verdict] non-200 status; see body above", file=sys.stderr)
        return 3
    print("[verdict] no explicit failure flag; inspect `res` above", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())

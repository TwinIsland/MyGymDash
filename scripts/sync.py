#!/usr/bin/env python3
"""
READ-ONLY sync: Xunji (训记) training + body data -> site/data/*.json

Only calls the two read endpoints. Keys come from env (XUNJI_TRAIN_KEY,
XUNJI_BODY_KEY) and are never printed. Response bodies are never printed
either (the repo and its Actions logs are public); logs only show counts and
server error messages. Only allowlisted fields are stored (notes are dropped;
heart rate is the API's summary plus its <=50-point bucketed curve).

Usage:
  sync.py                       # today + yesterday (in $SYNC_TZ, default Asia/Singapore)
  sync.py --date 2026-12-01
  sync.py --start 2026-11-01 --end 2026-11-30     # inclusive, max 92 days

Exit code: 0 ok (even if some days failed; they keep their old data), 1 config error,
2 every training request failed.
Writes "changed=true|false" to $GITHUB_OUTPUT when set.
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from probe_trains import NoRedirect, decode_body, redact  # noqa: E402

TRAIN_URL = "https://trains.xunjiapp.cn/api_trains_for_llm_v2"
BODY_URL = "https://api.xunjiapp.cn/open/body/query_gzip"
DATA_DIR = Path(__file__).resolve().parent.parent / "site" / "data"
SCHEMA = "mygymdash/1"
MAX_RANGE_DAYS = 92
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# ---- public field allowlists (field names as returned by the API) ----------
TRAIN_KEYS = ("localid", "datestr", "title", "start", "end", "trainColor")
MOVE_KEYS = ("index", "name", "type", "exetype", "difficulty", "cardio", "recordPreset",
             "restTime", "warn_restTime")
SET_KEYS = ("index", "done", "weight", "unit", "reps", "time", "timeLabel", "selfWeight",
            "setType", "rpe", "leftWeight", "rightWeight", "restSeconds")
METRIC_KEYS = ("distance", "calories", "kcal", "workoutTime", "pace", "cadence", "bpm",
               "avgHeartRate", "maxHeartRate", "minHeartRate")
HR_KEYS = ("avg", "max", "min", "duration", "count", "step")
HR_SERIES_KEYS = ("values", "peak")   # <=50 bucketed-average BPM points; point N is at ~N*step s
BODY_TYPES = ["weight", "bodyfat"]
BODY_KEYS = ("datestr", "date", "type", "value", "unit", "time", "timestamp")


def scalar(v):
    return v if isinstance(v, (str, int, float, bool)) or v is None else None


def pick(d, keys):
    return {k: scalar(d[k]) for k in keys if k in d and not isinstance(d[k], (dict, list))}


def clean_hr(h):
    if not isinstance(h, dict):
        return None
    out = pick(h, HR_KEYS)
    for k in HR_SERIES_KEYS:
        v = h.get(k)
        if isinstance(v, list) and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v):
            out[k] = v[:200]
    return out or None


def clean_set(s):
    if not isinstance(s, dict):
        return None
    out = pick(s, SET_KEYS)
    if isinstance(s.get("metrics"), dict):
        m = pick(s["metrics"], METRIC_KEYS)
        if m:
            out["metrics"] = m
    h = clean_hr(s.get("heartRate"))
    if h:
        out["heartRate"] = h
    if isinstance(s.get("items"), list):          # superset round
        items = []
        for it in s["items"]:
            if isinstance(it, dict):
                sub = clean_set(it.get("set"))
                items.append({"name": scalar(it.get("name")), **({"set": sub} if sub else {})})
        out["items"] = items
    if isinstance(s.get("dropSets"), list):
        out["dropSets"] = [x for x in map(clean_set, s["dropSets"]) if x]
    return out


def clean_move(m):
    if not isinstance(m, dict):
        return None
    out = pick(m, MOVE_KEYS)
    if isinstance(m.get("metrics"), dict):
        mm = pick(m["metrics"], METRIC_KEYS)
        if mm:
            out["metrics"] = mm
    out["sets"] = [x for x in map(clean_set, m.get("sets") or []) if x]
    return out


def clean_train(t, datestr):
    if not isinstance(t, dict):
        return None
    out = pick(t, TRAIN_KEYS)
    out["datestr"] = datestr
    h = clean_hr(t.get("heartRate"))
    if h:
        out["heartRate"] = h
    out["movements"] = [x for x in map(clean_move, t.get("movements") or []) if x]
    if not out["movements"]:
        return None                                # empty placeholder session
    if not out.get("start") and not any(s.get("done") for m in out["movements"] for s in m["sets"]):
        return None                                # planned template, workout not started yet
    return out


# ---- HTTP -------------------------------------------------------------------
def post(url, key, payload):
    """Returns (obj|None, err|None). Never prints the body."""
    req = urllib.request.Request(
        url, method="POST", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json",
                 "Accept": "application/json", "Accept-Encoding": "gzip",
                 "User-Agent": "mygymdash-sync/0.1"})
    try:
        resp = urllib.request.build_opener(NoRedirect).open(req, timeout=30)
        status, headers, raw = resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        status, headers, raw = e.code, e.headers, (e.read() if e.fp else b"")
    except (urllib.error.URLError, OSError) as e:
        return None, f"network error: {redact(repr(getattr(e, 'reason', e)), key)}"
    text = decode_body(raw, headers.get("Content-Encoding", "") if headers else "").decode("utf-8", "replace")
    try:
        obj = json.loads(text)
    except ValueError:
        return None, f"HTTP {status}, non-JSON body ({len(text)} chars)"
    if isinstance(obj, dict) and obj.get("success") is False:
        return obj, redact(f"server error: code={obj.get('code')!r} field={obj.get('field')!r} "
                           f"res={str(obj.get('res'))[:200]!r}", key)
    if status != 200:
        return None, f"HTTP {status}"
    return obj, None


def retry_wait_seconds(obj):
    """Seconds to wait if this is a rate-limit failure, else None."""
    if not isinstance(obj, dict):
        return None
    msg = str(obj.get("res", "")).lower()
    if "retry_after_ms" in obj:
        try:
            return float(obj["retry_after_ms"]) / 1000 + 1
        except (TypeError, ValueError):
            pass
    if "frequent" in msg or "频繁" in msg:
        m = re.search(r"(\d+(?:\.\d+)?)\s*(ms|s|秒)", msg)
        if m:
            v = float(m.group(1))
            return (v / 1000 if m.group(2) == "ms" else v) + 1
        return 31
    return None


def post_polite(url, key, payload):
    """One request; on rate limit wait as told (<=60 s) and retry exactly once."""
    obj, err = post(url, key, payload)
    wait = retry_wait_seconds(obj) if err else None
    if wait is not None and wait <= 60:
        print(f"  rate-limited, waiting {wait:.0f}s then retrying once")
        time.sleep(wait)
        obj, err = post(url, key, payload)
    return obj, err


# ---- storage ----------------------------------------------------------------
def load(path, field):
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
        if d.get("placeholder"):                   # frontend demo data: discard entirely
            return None
        v = d.get(field)
        return v if isinstance(v, list) else []
    except (OSError, ValueError, AttributeError):
        return []


def save(path, field, items, old):
    if items == old and path.exists():
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = {"schema": SCHEMA,
           "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           field: items}
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return True


# ---- sync steps -------------------------------------------------------------
def sync_trains(key, days):
    path = DATA_DIR / "trains.json"
    old = load(path, "trains")
    trains = list(old or [])
    ok = 0
    for i, d in enumerate(days):
        if i:
            time.sleep(2)                          # distinct days; limit is per training day
        obj, err = post_polite(TRAIN_URL, key, {"schema_version": "train_open_api_v2",
                                                "datestr": d, "include_full_data": True})
        res = obj.get("res") if isinstance(obj, dict) and not err else None
        got = res.get("trains") if isinstance(res, dict) else res
        if err or not isinstance(got, list):
            print(f"{d}: FAILED, keeping stored data ({err or 'unexpected response shape'})")
            continue
        ok += 1
        fresh = [x for x in (clean_train(t, d) for t in got) if x]
        trains = [t for t in trains if t.get("datestr") != d] + fresh   # replace the whole day
        print(f"{d}: {len(fresh)} session(s)" + (" [truncated by server]" if isinstance(res, dict) and res.get("truncated") else ""))
    trains.sort(key=lambda t: (t.get("datestr") or "", t.get("start") or 0))
    return save(path, "trains", trains, old), ok


def sync_body(key, start, end):
    path = DATA_DIR / "body.json"
    old = load(path, "records")
    fetched, offset, limit = [], 0, 200
    for page in range(10):
        if page:
            time.sleep(16)                         # 15 s limit on this endpoint
        obj, err = post_polite(BODY_URL, key, {"start_date": start, "end_date": end, "types": BODY_TYPES,
                                               "include_latest": False, "include_records": True,
                                               "limit": limit, "offset": offset})
        res = obj.get("res") if isinstance(obj, dict) and not err else None
        recs = res.get("records") if isinstance(res, dict) else None
        if err or not isinstance(recs, list):
            print(f"body {start}..{end}: FAILED, keeping stored data ({err or 'unexpected response shape'})")
            return False
        fetched += [pick(r, BODY_KEYS) for r in recs if isinstance(r, dict)]
        if not res.get("truncated") and len(recs) < limit:
            break
        offset += len(recs) or limit

    def day(r):
        return str(r.get("datestr") or r.get("date") or "")[:10]
    fetched = [r for r in fetched if day(r) and r.get("type") in BODY_TYPES]
    merged = {(day(r), r.get("type")): r for r in (old or []) if not (start <= day(r) <= end)}  # replace range
    for r in fetched:
        merged[(day(r), r.get("type"))] = r        # last record of a day wins
    records = [merged[k] for k in sorted(merged)]
    print(f"body {start}..{end}: {len(fetched)} record(s) fetched, {len(records)} stored")
    return save(path, "records", records, old)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--date", default="")
    ap.add_argument("--start", default="")
    ap.add_argument("--end", default="")
    a = ap.parse_args()
    for v in (a.date, a.start, a.end):
        if v and not DATE_RE.match(v):
            sys.exit(f"bad date {v!r}: expected YYYY-MM-DD")

    try:
        from zoneinfo import ZoneInfo
        today = dt.datetime.now(ZoneInfo(os.environ.get("SYNC_TZ") or "Asia/Singapore")).date()
    except Exception as e:  # bad tz name
        sys.exit(f"bad SYNC_TZ: {e}")

    if a.date and (a.start or a.end):
        sys.exit("use either --date or --start/--end, not both")
    if a.date:
        start = end = dt.date.fromisoformat(a.date)
    elif a.start or a.end:
        start = dt.date.fromisoformat(a.start or a.end)
        end = dt.date.fromisoformat(a.end or a.start)
    else:
        start, end = today - dt.timedelta(days=1), today
    if end < start:
        sys.exit("end is before start")
    n = (end - start).days + 1
    if n > MAX_RANGE_DAYS:
        sys.exit(f"range is {n} days; max {MAX_RANGE_DAYS}")
    days = [(start + dt.timedelta(days=i)).isoformat() for i in range(n)]

    tkey = os.environ.get("XUNJI_TRAIN_KEY", "").strip()
    bkey = os.environ.get("XUNJI_BODY_KEY", "").strip()
    if not tkey:
        sys.exit("XUNJI_TRAIN_KEY is not set")

    print(f"training: {days[0]}..{days[-1]} ({n} day(s), full mode)")
    changed, ok = sync_trains(tkey, days)
    if bkey:
        # default run looks a week back so late-entered weigh-ins are picked up
        bstart = min(start, today - dt.timedelta(days=7)) if not (a.date or a.start or a.end) else start
        changed |= sync_body(bkey, bstart.isoformat(), end.isoformat())
    else:
        print("XUNJI_BODY_KEY not set: skipping body data")

    print(f"changed={str(changed).lower()}")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.write(f"changed={str(changed).lower()}\n")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())

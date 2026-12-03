#!/usr/bin/env python3
"""
Mask raw API dumps before they are committed to a PUBLIC branch.

Structure, keys, numbers, booleans and format-revealing strings are kept;
free text (notes etc.) is replaced by "<masked:len=N>".
Strings are kept only if (a) their key is in KEEP_KEYS, or (b) they look
numeric / date / time / colour-like.

Usage: mask.py <in_dir> <out_dir>
"""
import json
import re
import sys
from pathlib import Path

KEEP_KEYS = {"name", "type", "unit", "setType", "datestr", "schema_version", "title",
             "code", "field", "recordPreset", "difficulty", "trainColor", "date",
             "start_date", "end_date", "source"}
SAFE_RE = re.compile(r"^[\d\s.:,+\-/%#a-fA-FTZ]*$")  # numbers, dates, paces, hex colours


def mask(v, key=None, keep_all=False):
    if isinstance(v, dict):
        return {k: mask(x, k, keep_all) for k, x in v.items()}
    if isinstance(v, list):
        return [mask(x, key, keep_all) for x in v]
    if isinstance(v, str):
        if keep_all or key in KEEP_KEYS or SAFE_RE.match(v):
            return v
        return f"<masked:len={len(v)}>"
    return v


def main():
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    dst.mkdir(parents=True, exist_ok=True)
    for f in sorted(src.glob("*.json")):
        text = f.read_text(encoding="utf-8")
        try:
            obj = json.loads(text)
        except ValueError:
            (dst / f.name).write_text(json.dumps({"_not_json": True, "_len": len(text)}) + "\n")
            continue
        # server error messages are needed verbatim for debugging
        failed = isinstance(obj, dict) and obj.get("success") is False
        (dst / f.name).write_text(
            json.dumps(mask(obj, keep_all=failed), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"masked {f.name}")


if __name__ == "__main__":
    main()

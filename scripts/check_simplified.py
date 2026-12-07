#!/usr/bin/env python3
"""Simplified-char scan — zh-TW language policy guard (issue #73).

Scans markdown sources for simplified-only characters that must never ship
in zh-TW deliverables. Stdlib-only, offline, no deps.

Usage:
    python3 scripts/check_simplified.py [path ...]

Default targets: pipeline/*.md, README.md, design.md, docs/*.md (when present).
Exit codes: 0 = clean, 1 = violations found (file:line:char listed).
Wired into CI as a blocking job and into scripts/verify.sh.
"""
import pathlib
import sys

# Simplified-only characters (traditional counterparts exist for all of these;
# none is a legitimate traditional glyph, so false positives are near-zero).
SEED = (
    "响点归为个来说话这还让发变时间问题对过运远违边达"
    "许论设访证评读调预领额风飞饭马鱼鸟鸡黄绿红继续"
    "产从业从会单静计"
)


def default_targets():
    ts = sorted(pathlib.Path("pipeline").glob("*.md"))
    for name in ("README.md", "design.md"):
        p = pathlib.Path(name)
        if p.exists():
            ts.append(p)
    d = pathlib.Path("docs")
    if d.exists():
        ts.extend(sorted(d.glob("*.md")))
    return ts


def main(argv):
    files = [pathlib.Path(p) for p in argv] if argv else default_targets()
    bad = []
    scanned = 0
    for f in files:
        try:
            text = f.read_text(encoding="utf-8")
        except (FileNotFoundError, UnicodeDecodeError):
            continue
        scanned += 1
        for ln, line in enumerate(text.splitlines(), 1):
            for ch in line:
                if ch in SEED:
                    bad.append(f"{f}:{ln}: {ch}")
    if bad:
        print(f"SIMPLIFIED-CHAR VIOLATIONS ({len(bad)}):")
        for b in bad:
            print("  " + b)
        print("fix: python3 ~/.hermes/scripts/s2t.py <file> <out>  (idempotent)")
        return 1
    print(f"OK: no simplified-only chars in {scanned} scanned file(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
#!/usr/bin/env python3
"""Build site/assets/ from upstream open-licensed sources.

Not run by CI; run by hand when the rules or icon list change:

    # fetch sources (any scratch dir)
    git clone --depth 1 https://github.com/everkinetic/data everkinetic
    git clone --depth 1 https://github.com/Foveluy/Xunji-movements xunji
    curl -sL https://registry.npmjs.org/@tabler/icons/-/icons-3.55.0.tgz | tar xz -C tabler
    curl -sL https://registry.npmjs.org/react-body-highlighter/-/react-body-highlighter-2.0.5.tgz | tar xz -C rbh
    python3 tools/build_assets.py --everkinetic everkinetic --tabler tabler/package \
        --body rbh/package --xunji xunji/README.md

Requires Pillow and numpy. See site/assets/CREDITS.md for licenses.
"""
import argparse, json, os, re, shutil, sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from exercise_rules import GROUPS, ICON, RULES  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..", "site", "assets")

# Tabler icons used by the page (outline style unless listed in FILLED).
ICONS = """
barbell calendar calendar-week calendar-stats calendar-event flame heart-rate-monitor
heartbeat activity activity-heartbeat run walk bike swimming jump-rope stairs-up kayak
yoga stretching mountain treadmill scale chart-line chart-bar chart-area-line chart-dots
chart-pie clock stopwatch hourglass history help-circle info-circle refresh trending-up
trending-down arrow-up-right arrow-down-right chevron-left chevron-right chevron-down
chevron-up x menu-2 trophy award medal target flag bolt list-details layout-dashboard
weight dumbbell repeat stack-2 route moon sun brand-github external-link body-scan
ruler-measure gauge timeline flame-off sparkles
""".split()
FILLED = "flame heart trophy bolt star".split()

# ---------------------------------------------------------------- icons
def build_icons(tabler):
    out = os.path.join(ROOT, "icons"); os.makedirs(out, exist_ok=True)
    for name in ICONS:
        src = os.path.join(tabler, "icons", "outline", name + ".svg")
        shutil.copyfile(src, os.path.join(out, name + ".svg"))
    for name in FILLED:
        src = os.path.join(tabler, "icons", "filled", name + ".svg")
        shutil.copyfile(src, os.path.join(out, name + "-filled.svg"))
    return sorted(os.listdir(out))

# ---------------------------------------------------------------- body map
def parse_body(rbh):
    src = open(os.path.join(rbh, "src", "assets", "index.ts"), encoding="utf8").read()
    meta = open(os.path.join(rbh, "src", "component", "metadata.ts"), encoding="utf8").read()
    consts = dict(re.findall(r"(\w+): '([\w-]+)'", meta))
    views = {}
    for view, block in re.findall(r"export const (\w+)Data[^=]*=\s*\[(.*?)\n\];", src, re.S):
        polys = []
        for const, pts in re.findall(r"MuscleType\.(\w+),\s*svgPoints:\s*\[(.*?)\]", block, re.S):
            for p in re.findall(r"'([^']+)'", pts):
                polys.append((consts[const], p.strip()))
        views[view] = polys
    return views  # {'anterior': [(muscle, points)], 'posterior': [...]}

BODY_CSS = (".m{fill:var(--muscle-idle,#d5d9e0);stroke:var(--muscle-stroke,#fff);stroke-width:.4}"
            ".m.head,.m.knees,.m.left-soleus,.m.right-soleus{fill:var(--muscle-base,#e7eaef)}")

def body_svg(polys, highlight=None, secondary=(), css=True, dx=0):
    g = []
    for m, pts in polys:
        cls = "m " + m
        if highlight and m in highlight: cls += " on"
        elif m in secondary: cls += " on2"
        g.append(f'<polygon class="{cls}" data-muscle="{m}" points="{pts}"/>')
    return f'<g transform="translate({dx} 0)">' + "".join(g) + "</g>"

def build_body(rbh):
    views = parse_body(rbh)
    out = os.path.join(ROOT, "body"); os.makedirs(out, exist_ok=True)
    head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} 200">'
    style = f"<style>{BODY_CSS}.m.on{{fill:var(--muscle-on,currentColor)}}.m.on2{{fill:var(--muscle-on2,currentColor);fill-opacity:.45}}</style>"
    for view, fname in (("anterior", "front"), ("posterior", "back")):
        with open(os.path.join(out, fname + ".svg"), "w") as f:
            f.write(head.format(w=100) + style + body_svg(views[view]) + "</svg>")
    # combined front+back figure, and one pre-highlighted figure per group
    both = lambda hi=None, sec=(): (head.format(w=200) + style + body_svg(views["anterior"], hi, sec)
                                     + body_svg(views["posterior"], hi, sec, dx=100) + "</svg>")
    with open(os.path.join(out, "body.svg"), "w") as f:
        f.write(both())
    for g, ms in GROUP_MUSCLES.items():
        with open(os.path.join(out, f"group-{g}.svg"), "w") as f:
            f.write(both(set(ms)))
    return sorted({m for v in views.values() for m, _ in v})

# Body-map muscles that represent each group (for group-<g>.svg).
GROUP_MUSCLES = {
    "chest": ["chest"], "back": ["upper-back", "lower-back", "trapezius"],
    "shoulders": ["front-deltoids", "back-deltoids"], "biceps": ["biceps"],
    "triceps": ["triceps"], "forearm": ["forearm"],
    "legs": ["quadriceps", "hamstring", "adductor", "abductors"], "glutes": ["gluteal"],
    "calves": ["calves", "left-soleus", "right-soleus"], "core": ["abs", "obliques"],
}

# ---------------------------------------------------------------- demo GIFs
SIZE, NT, NG, FRAC = 256, 2, 8, 0.65

def _load(p):
    return np.asarray(Image.open(p).convert("L"), dtype=np.float32) / 255.0

def _xcorr(a, b):
    """Integer translation of b w.r.t. a maximising ink overlap (FFT)."""
    H = max(a.shape[0], b.shape[0]) * 2; W = max(a.shape[1], b.shape[1]) * 2
    A = np.zeros((H, W)); B = np.zeros((H, W))
    A[:a.shape[0], :a.shape[1]] = 1 - a; B[:b.shape[0], :b.shape[1]] = 1 - b
    c = np.fft.irfft2(np.fft.rfft2(A) * np.conj(np.fft.rfft2(B)), s=(H, W))
    dy, dx = np.unravel_index(np.argmax(c), c.shape)
    return (dy - H if dy > H // 2 else dy), (dx - W if dx > W // 2 else dx)

def make_demo(ek, e, out):
    slug = e["name"]
    web = [os.path.join(ek, "src", "images-web", os.path.basename(x)) for x in (e.get("img") or [])]
    if not (len(web) == 2 and all(map(os.path.exists, web))):
        web = [os.path.join(ek, "src", "images-web", f"{slug}-{k}.png") for k in (1, 2)]
    if not all(map(os.path.exists, web)):
        p = os.path.join(ek, "dist", "png", e["id_num"] + "-relaxation.png")
        web = [p, p.replace("relaxation", "tension")]
    a, b = _load(web[0]), _load(web[1])
    # The two frames are drawn on independent canvases. Align them on the
    # ground-contact region (feet/bench/seat), static in nearly every
    # movement; hanging movements align on the whole figure (bar).
    if re.search(r"pull-ups?|chin-ups?", slug):
        dy, dx = _xcorr(a, b)
    else:
        a0, b0 = int(a.shape[0] * FRAC), int(b.shape[0] * FRAC)
        dy, dx = _xcorr(a[a0:], b[b0:]); dy += a0 - b0
    y0, x0 = min(0, dy), min(0, dx)
    y1, x1 = max(a.shape[0], dy + b.shape[0]), max(a.shape[1], dx + b.shape[1])
    ca = np.ones((y1 - y0, x1 - x0)); cb = ca.copy()
    ca[-y0:-y0 + a.shape[0], -x0:-x0 + a.shape[1]] = a
    cb[dy - y0:dy - y0 + b.shape[0], dx - x0:dx - x0 + b.shape[1]] = b
    ys, xs = np.where(np.minimum(ca, cb) < 0.9); pad = 12
    sl = (slice(max(ys.min() - pad, 0), ys.max() + pad), slice(max(xs.min() - pad, 0), xs.max() + pad))
    ca, cb = ca[sl], cb[sl]
    s = max(ca.shape)
    def sq(m):
        py, px = s - m.shape[0], s - m.shape[1]
        return np.pad(m, ((py // 2, py - py // 2), (px // 2, px - px // 2)), constant_values=1)
    ca, cb = sq(ca), sq(cb)
    img = lambda m: Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).resize((SIZE, SIZE), Image.LANCZOS)
    ts = [0] + [0.5 - 0.5 * np.cos(np.pi * k / (NT + 1)) for k in range(1, NT + 1)] + [1]
    frames = [img((1 - t) * ca + t * cb) for t in ts]
    seq = frames + frames[-2:0:-1]
    tw = 60
    dur = [800] + [tw] * NT + [800] + [tw] * NT
    pal = Image.new("P", (1, 1))
    pal.putpalette(sum([[int(v)] * 3 for v in np.linspace(0, 255, NG)], []))
    q = [f.convert("RGB").quantize(palette=pal, dither=Image.Dither.NONE) for f in seq]
    q[0].save(os.path.join(out, slug + ".gif"), save_all=True, append_images=q[1:],
              duration=dur, loop=0, optimize=True, disposal=1)
    frames[0].convert("RGB").save(os.path.join(out, slug + ".jpg"), quality=80, optimize=True, progressive=True)

def build_demos(ek):
    db = {e["name"]: e for e in json.load(open(os.path.join(ek, "exercises.json")))}
    out = os.path.join(ROOT, "exercises"); os.makedirs(out, exist_ok=True)
    slugs = sorted({r[1] for r in RULES if r[1]})
    info = {}
    for s in slugs:
        e = db[s]
        make_demo(ek, e, out)
        info[s] = {
            "title_en": e.get("title") or s.replace("-", " ").title(),
            "gif": f"exercises/{s}.gif", "img": f"exercises/{s}.jpg",
            "source": f"https://github.com/everkinetic/data (#{e['id_num']})",
        }
    return info

# ---------------------------------------------------------------- map.json
def js_rule(pat):
    flags = ""
    if pat.startswith("(?i)"):
        pat, flags = pat[4:], "i"
    return pat, flags

def norm(name):
    return re.sub(r"\s+", "", name)

def resolve(name):
    name = norm(name)
    for i, (pat, slug, g, prim, sec, icon) in enumerate(RULES):
        if re.search(pat, name):
            return i
    return None

def build_map(demos, xunji_readme):
    groups = {g: {"label": lab, "icon": ic, "figure": f"body/group-{g}.svg" if g in GROUP_MUSCLES else None}
              for g, (lab, ic) in GROUPS.items()}
    rules = []
    for pat, slug, g, prim, sec, icon in RULES:
        p, fl = js_rule(pat)
        rules.append({"pattern": p, "flags": fl, "slug": slug, "group": g,
                      "icon": ICON.get(icon) if icon else GROUPS[g][1],
                      "primary": prim, "secondary": sec})
    names = []
    if xunji_readme:
        for line in open(xunji_readme, encoding="utf8"):
            m = re.match(r"\|\s*\d+\s*\|\s*(.+?)\s*\|\s*$", line)
            if m: names.append(m.group(1))
    exact, unmatched = {}, []
    for n in names:
        i = resolve(n)
        if i is None: unmatched.append(n)
        else: exact[n] = i
    doc = {
        "schema": "mygymdash-assets/1",
        "how_to_use": ("Look up a movement name: 1) exact[name] (optional, may be empty) gives an index into rules; "
                       "2) otherwise test rules in order with new RegExp(pattern, flags), first match wins; "
                       "Rules are tested against the name with all whitespace removed. 3) otherwise use fallback. rule.slug (may be null) keys into exercises. "
                       "All paths are relative to site/assets/. See lookup.js."),
        "fallback": {"group": "other", "icon": "barbell", "slug": None, "primary": [], "secondary": []},
        "groups": groups,
        "exercises": demos,
        "rules": rules,
        # Exact-name table intentionally left empty: the Xunji name list has no
        # stated license, so it is only used locally to test rule coverage.
        "exact": {},
    }
    with open(os.path.join(ROOT, "exercises", "map.json"), "w", encoding="utf8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    return len(names), unmatched

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--everkinetic", required=True)
    ap.add_argument("--tabler", required=True)
    ap.add_argument("--body", required=True)
    ap.add_argument("--xunji")
    a = ap.parse_args()
    icons = build_icons(a.tabler)
    muscles = build_body(a.body)
    demos = build_demos(a.everkinetic)
    n, un = build_map(demos, a.xunji)
    print(f"icons={len(icons)} muscles={len(muscles)} demos={len(demos)} xunji={n} unmatched={len(un)}")
    if un: print("unmatched (use fallback):", " ".join(un))

if __name__ == "__main__":
    main()

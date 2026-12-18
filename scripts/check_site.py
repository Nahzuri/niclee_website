#!/usr/bin/env python3
"""Standalone QA and Visual Style v2.0 checker for the niclee.co repository.

Usage:
    python3 scripts/check_site.py
"""
import html.parser
import pathlib
import re
import sys
import urllib.parse

SITE_ROOT = pathlib.Path(__file__).resolve().parents[1]
CSS_PATH = SITE_ROOT / "assets" / "css" / "style.css"

REQUIRED_FILES = [
    "CNAME",
    ".nojekyll",
    "index.html",
    "research.html",
    "methodology.html",
    "teaching.html",
    "about.html",
    "eden.html",
    "aguahoja-iii.html",
    "aguahoja-ii.html",
    "aguahoja-i.html",
    "synthetic-apiary.html",
    "virtual-animate.html",
    "radiofungi.html",
    "avia.html",
    "art.html",
    "cv/NicLee_CV.pdf",
    "assets/css/style.css",
    "assets/js/site.js",
]

ALLOWED_HEX = {
    "#ffffff", "#f0f0f0", "#2b2b2b", "#d9d9d9", "#949494", "#767676", "#4a4a4a", "#1f1f1f",
    "#000000", "#161616", "#1c1c1c", "#2e2e2e", "#6b6b6b", "#8c8c8c", "#c8c8c8", "#f2f2f2",
}

REQUIRED_TOKENS = [
    "--paper:#ffffff", "--tint:#f0f0f0", "--dark:#2b2b2b", "--rule:#d9d9d9",
    "--stroke:#949494", "--muted:#767676", "--text:#4a4a4a", "--ink:#1f1f1f",
    "--fs-label:11px", "--fs-small:13px", "--fs-body:17px", "--fs-head:22px", "--fs-title:38px",
    "--track:.12em",
    "--s1:4px", "--s2:8px", "--s3:16px", "--s4:32px", "--s5:64px", "--s6:128px",
]


class PageInspector(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self.media, self.imgs = [], [], []
        self.h1_count = 0
        self.landmarks = set()

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == "h1":
            self.h1_count += 1
        if tag in ("nav", "main", "footer", "header"):
            self.landmarks.add(tag)
        if tag == "a" and d.get("href"):
            self.links.append(d["href"])
        if tag in ("img", "video", "iframe", "script") and d.get("src"):
            self.media.append((tag, d["src"]))
        if tag == "video" and d.get("poster"):
            self.media.append(("poster", d["poster"]))
        if tag == "img":
            self.imgs.append(d)
        if tag == "link" and d.get("href") and d.get("rel") in ("stylesheet", "icon"):
            self.media.append(("link", d["href"]))


def resolve_local(html_path: pathlib.Path, ref: str):
    if not ref or ref.startswith(("http://", "https://", "mailto:", "tel:", "data:", "javascript:", "#")):
        return None
    clean = urllib.parse.urlsplit(ref).path
    if not clean:
        return None
    return (SITE_ROOT / clean.lstrip("/")) if clean.startswith("/") else (html_path.parent / clean).resolve()


def main():
    blockers, warnings = [], []

    for rel in REQUIRED_FILES:
        if not (SITE_ROOT / rel).exists():
            blockers.append(f"MISSING FILE: {rel}")

    cname = SITE_ROOT / "CNAME"
    if cname.exists() and cname.read_text(encoding="utf-8").strip() != "niclee.co":
        blockers.append("CNAME must equal 'niclee.co'")

    for hp in sorted(SITE_ROOT.glob("*.html")):
        p = PageInspector()
        p.feed(hp.read_text(encoding="utf-8"))
        if p.h1_count != 1:
            blockers.append(f"{hp.name}: expected 1 <h1>, found {p.h1_count}")
        for lm in ("nav", "main", "footer"):
            if lm not in p.landmarks:
                blockers.append(f"{hp.name}: missing <{lm}>")
        for href in p.links:
            target = resolve_local(hp, href)
            if target is not None and not target.exists():
                blockers.append(f"{hp.name}: broken link -> {href}")
        for tag, src in p.media:
            target = resolve_local(hp, src)
            if target is not None and not target.exists():
                blockers.append(f"{hp.name}: broken {tag} -> {src}")

    css = CSS_PATH.read_text(encoding="utf-8")
    css_compact = re.sub(r"\s*:\s*", ":", css)
    for tok in REQUIRED_TOKENS:
        if tok not in css_compact:
            blockers.append(f"MISSING CSS TOKEN: {tok}")
    for h in sorted(set(x.lower() for x in re.findall(r"#[0-9a-fA-F]{3,8}\b", css))):
        if h not in ALLOWED_HEX:
            blockers.append(f"UNAUTHORIZED CSS COLOR: {h}")

    total_bytes = sum(f.stat().st_size for f in SITE_ROOT.rglob("*") if f.is_file() and ".git" not in f.parts)
    for f in SITE_ROOT.rglob("*"):
        if f.is_file() and ".git" not in f.parts:
            mb = f.stat().st_size / 1024 / 1024
            if mb > 95:
                blockers.append(f"GITHUB 100MB LIMIT RISK: {f.relative_to(SITE_ROOT)} ({mb:.1f} MB)")
            elif mb > 10:
                warnings.append(f"HEAVY ASSET (>10 MB): {f.relative_to(SITE_ROOT)} ({mb:.1f} MB)")

    print(f"niclee.co standalone check · {total_bytes/1024/1024:.1f} MB · Blockers: {len(blockers)} · Warnings: {len(warnings)}")
    for b in blockers:
        print(f"  [BLOCKER] {b}")
    for w in warnings:
        print(f"  [WARN]    {w}")
    sys.exit(1 if blockers else 0)


if __name__ == "__main__":
    main()

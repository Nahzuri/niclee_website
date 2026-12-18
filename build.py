#!/usr/bin/env python3
"""Build niclee.co from _content/new-site/*.md into static HTML. Standard library only.

    python3 build.py

Markdown subset (one block per blank-line-separated chunk):
  ![caption](src) ![caption](src)        image row; 1 image = full width. Heights align automatically.
  [[video src | caption]] ...            video row (muted, looping, lazy plays when visible)
  [[vimeo id | caption]]                 responsive 16:9 Vimeo embed
  [[thumb src | alt | href]]             linked visual thumbnail in a section's left column
  ## Heading                             starts a section (heading left, text right) with slugified id
  ? Question subheading                  Heading-italic question subheading (.t-head.i.q-sub)
  - item                                 record list
  Role: ... / Team: ... / Studio: ...    credit lines (shown beside the intro or inside Credits)
  ~ text                                 small italic line (annotations, notes)
  anything else                          paragraph. Inline: [text](url), *italic*
The first image on a page, if it comes first, is the full-width hero.
"""
import hashlib, html, os, re, struct

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "_content", "new-site")
SITE_URL = "https://niclee.co"
EMAIL = "nal@niclee.co"
SOCIAL = [
    ("LinkedIn", "https://www.linkedin.com/in/nicolas-lee-692197b7/"),
    ("Instagram", "https://www.instagram.com/edlinic.lee/"),
]

WORK_ORDER = [
    "eden",
    "aguahoja-iii",
    "aguahoja-ii",
    "aguahoja-i",
    "synthetic-apiary",
    "virtual-animate",
    "radiofungi",
    "avia",
    # "art",  # hidden for now
]
PROJECTS_SLUGS = set(["index"] + WORK_ORDER)
RESEARCH_SLUGS = {"research", "methodology"}

NAV = [
    ("Projects", "index.html"),
    ("Research", "research.html"),
    ("Teaching", "teaching.html"),
    ("About", "about.html"),
    ("CV", "cv/NicLee_CV.pdf"),
]

META_KEYS = (
    "Studio",
    "Role",
    "Research team",
    "School",
    "Team",
    "Collaborators",
    "Substructure",
    "Music",
    "Video",
    "Support",
    "Student work",
)

CONFIDENTIAL = "Additional client and EDEN work is under confidentiality and available for review on request."


# ---------- image sizes (for layout stability and aligned rows) ----------
def image_size(path):
    with open(path, "rb") as f:
        head = f.read(26)
        if head[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", head[16:24])
        if head[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", head[6:10])
        if head[:2] == b"\xff\xd8":
            f.seek(2)
            while True:
                b = f.read(1)
                while b and b != b"\xff":
                    b = f.read(1)
                while b == b"\xff":
                    b = f.read(1)
                if not b:
                    break
                marker = b[0]
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    f.read(3)
                    h, w = struct.unpack(">HH", f.read(4))
                    return w, h
                seg = struct.unpack(">H", f.read(2))[0]
                f.seek(seg - 2, 1)
    return (4, 3)


def slugify(text):
    plain = re.sub(r"<[^>]+>", "", text)
    plain = re.sub(r"[^a-zA-Z0-9\s-]", "", plain).strip().lower()
    return re.sub(r"[-\s]+", "-", plain)


# ---------- markdown subset ----------
def inline(s):
    s = html.escape(s, quote=False)

    def link(m):
        text, url = m.group(1), m.group(2)
        ext = url.startswith("http")
        attrs = ' target="_blank" rel="noopener"' if ext else ""
        return f'<a href="{html.escape(url)}"{attrs}>{text}</a>'

    s = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", link, s)
    s = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", s)
    return s


IMG = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")
VID = re.compile(r"\[\[video\s+(\S+)\s*\|\s*([^\]]+)\]\]")
VIM = re.compile(r"\[\[vimeo\s+(\S+)\s*\|\s*([^\]]+)\]\]")
THUMB = re.compile(r"\[\[thumb\s+(\S+)\s*\|\s*([^|\]]+)\s*\|\s*([^\]]+)\]\]")


def figure_img(cap, src, hero=False):
    w, h = image_size(os.path.join(ROOT, src))
    ratio = w / h
    loading = "eager" if hero else "lazy"
    alt = html.escape(cap or "", quote=True)
    title_attr = f' title="{alt}"' if alt else ""
    return (
        f'<figure class="zoom" style="flex:{ratio:.4f}"><img src="{src}" alt="{alt}"{title_attr} width="{w}" height="{h}" '
        f'loading="{loading}" decoding="async"></figure>'
    )


def figure_vid(src, cap):
    poster = src.replace("assets/video/", "assets/img/").rsplit(".", 1)[0] + ".jpg"
    meta = html.escape(cap, quote=True)
    return (
        f'<figure><video src="{src}" poster="{poster}" muted loop playsinline preload="none" data-autoplay '
        f'aria-label="{meta}" title="{meta}"></video></figure>'
    )


def render_thumb(src, cap, href):
    src, cap, href = src.strip(), cap.strip(), href.strip()
    w, h = image_size(os.path.join(ROOT, src))
    ext = href.startswith("http")
    attrs = ' target="_blank" rel="noopener"' if ext else ""
    alt = html.escape(cap, quote=True)
    return (
        f'<a class="sec-thumb" href="{html.escape(href)}"{attrs}>'
        f'<img src="{src}" alt="{alt}" title="{alt}" width="{w}" height="{h}" loading="lazy" decoding="async">'
        f'</a>'
    )


def parse(path):
    raw = open(path, encoding="utf-8").read()
    m = re.match(r"---\n(.*?)\n---\n(.*)", raw, re.S)
    front = dict(line.split(": ", 1) for line in m.group(1).splitlines() if ": " in line)
    blocks = [b.strip() for b in re.split(r"\n\s*\n", m.group(2)) if b.strip()]
    return front, blocks


def classify(block):
    if IMG.fullmatch(block) or (IMG.search(block) and IMG.sub("", block).strip() == ""):
        return "img"
    if VID.search(block) and VID.sub("", block).strip() == "":
        return "vid"
    if VIM.fullmatch(block):
        return "vimeo"
    if THUMB.fullmatch(block):
        return "thumb"
    if block.startswith("## "):
        return "h2"
    if block.startswith("? "):
        return "qsub"
    lines = block.splitlines()
    if all(l.startswith("- ") for l in lines):
        return "list"
    if all(re.match(r"(%s): " % "|".join(META_KEYS), l) for l in lines):
        return "meta"
    if block.startswith("~ "):
        return "small"
    return "p"


def render_text(kind, block):
    if kind == "list":
        items = "".join(f"<li>{inline(l[2:])}</li>" for l in block.splitlines())
        return f'<ul class="rec">{items}</ul>'
    if kind == "qsub":
        return f'<p class="t-head i q-sub">{inline(block[2:])}</p>'
    if kind == "small":
        return f'<p class="t-small i">{inline(block[2:])}</p>'
    if kind == "meta":
        rows = "".join(
            f"<div><dt>{html.escape(k)}</dt><dd>{inline(v)}</dd></div>"
            for k, v in (l.split(": ", 1) for l in block.splitlines())
        )
        return f'<dl class="meta">{rows}</dl>'
    return f'<p class="t-body">{inline(block)}</p>'


def render_row(kind, block):
    if kind == "img":
        figs = IMG.findall(block)
        return '<div class="row">' + "".join(figure_img(c, s) for c, s in figs) + "</div>"
    if kind == "vimeo":
        vid, cap = VIM.fullmatch(block).groups()
        sep = "&" if "?" in vid else "?"
        meta = html.escape(cap, quote=True)
        return (
            f'<div class="row"><figure class="embed"><div class="frame">'
            f'<iframe src="https://player.vimeo.com/video/{html.escape(vid)}{sep}dnt=1" '
            f'title="{meta}" aria-label="{meta}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>'
            f"</figure></div>"
        )
    vids = VID.findall(block)
    return '<div class="row videos">' + "".join(figure_vid(s, c) for s, c in vids) + "</div>"


def render_body(blocks, portrait=None):
    out, i = [], 0
    used_ids = set()

    if blocks and classify(blocks[0]) == "img" and len(IMG.findall(blocks[0])) == 1:
        cap, src = IMG.findall(blocks[0])[0]
        out.append(f'<div class="hero">{figure_img(cap, src, hero=True)}</div>')
        i = 1

    # intro: text and credits before the first row or heading
    text, meta = [], []
    while i < len(blocks) and classify(blocks[i]) in ("p", "meta", "small", "list", "qsub"):
        k = classify(blocks[i])
        (meta if k == "meta" else text).append(render_text(k, blocks[i]))
        i += 1

    if portrait:
        w, h = image_size(os.path.join(ROOT, portrait))
        meta.insert(0, f'<figure class="portrait"><img src="{portrait}" alt="Nic Lee" width="{w}" height="{h}" decoding="async"></figure>')

    if text or meta:
        cls = "intro" if meta else "intro solo"
        out.append(f'<div class="{cls}"><div class="text">{"".join(text)}</div><div>{"".join(meta)}</div></div>')

    section = None  # [raw_heading, heading_html, thumb_html, [body parts]]

    def close():
        nonlocal section
        if section:
            raw_head, head, thumb, parts = section
            cls = "block" if head else "block cont"
            if head:
                base_id = slugify(raw_head)
                sec_id = base_id
                n = 2
                while sec_id in used_ids:
                    sec_id = f"{base_id}-{n}"
                    n += 1
                used_ids.add(sec_id)
                id_attr = f' id="{sec_id}"' if sec_id else ""
                left = f'<div class="head-col"><h2 class="t-head">{head}</h2>{thumb}</div>' if thumb else f'<h2 class="t-head">{head}</h2>'
                out.append(f'<section class="{cls}"{id_attr}>{left}<div class="body">{"".join(parts)}</div></section>')
            else:
                out.append(f'<section class="{cls}"><div></div><div class="body">{"".join(parts)}</div></section>')
            section = None

    for b in blocks[i:]:
        k = classify(b)
        if k == "h2":
            close()
            raw_h = b[3:].strip()
            section = [raw_h, inline(raw_h), "", []]
        elif k == "thumb":
            src, cap, href = THUMB.fullmatch(b).groups()
            if section is None:
                section = ["", "", "", []]
            section[2] += render_thumb(src, cap, href)
        elif k in ("img", "vid", "vimeo"):
            close()
            out.append(render_row(k, b))
        else:
            if section is None:
                section = ["", "", "", []]
            section[3].append(render_text(k, b))

    close()
    return "\n".join(out)


def render_cards(slugs, pages, lead_first=False):
    cards = []
    for n, s in enumerate(slugs):
        f = pages[s][0]
        w, h = image_size(os.path.join(ROOT, f["cover"]))
        lead_cls = " lead" if (lead_first and n == 0) else ""
        loading = "eager" if n < 4 else "lazy"
        alt = html.escape(f'{f["title"]}, {f.get("subtitle", "")}'.rstrip(", "), quote=True)
        cards.append(
            f'<a class="card{lead_cls}" href="{s}.html"><div class="media">'
            f'<img src="{f["cover"]}" alt="{alt}" width="{w}" height="{h}" '
            f'loading="{loading}" decoding="async"></div>'
            f'<div class="on-rule"><span class="t-label">{html.escape(f["title"])}</span>'
            f'<span class="t-small">{inline(f.get("subtitle", ""))}</span></div></a>'
        )
    return "".join(cards)


def asset_ver(rel):
    data = open(os.path.join(ROOT, rel), "rb").read()
    return f"{rel}?v={hashlib.sha256(data).hexdigest()[:8]}"


# ---------- page shell ----------
def shell(front, slug, body, title_tag):
    def current(href):
        on = (
            href == slug + ".html"
            or (slug in PROJECTS_SLUGS and href == "index.html")
            or (slug in RESEARCH_SLUGS and href == "research.html")
        )
        return ' aria-current="page"' if on else ""

    nav = "".join(f'<a class="t-label" href="{href}"{current(href)}>{name}</a>' for name, href in NAV)
    desc = html.escape(front.get("description", ""), quote=True)
    url = SITE_URL + ("/" if slug == "index" else f"/{slug}.html")
    og_img = front.get("cover", "assets/img/eden/eden-pavilion-aerial.jpg")
    social = "".join(f'<a class="t-small" href="{u}" target="_blank" rel="noopener">{n}</a>' for n, u in SOCIAL)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title_tag)}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{url}">
<meta property="og:title" content="{html.escape(title_tag, quote=True)}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="{SITE_URL}/{og_img}">
<meta property="og:url" content="{url}">
<link rel="icon" href="assets/img/favicon.png">
<script>try{{var t=localStorage.getItem('theme');if(t)document.documentElement.setAttribute('data-theme',t)}}catch(e){{}}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;1,400&family=Inter:wght@300;400&display=swap">
<link rel="stylesheet" href="{asset_ver('assets/css/style.css')}">
</head>
<body>
<a class="skip t-label" href="#main">Skip to content</a>
<nav class="bar" aria-label="Primary"><div class="wrap">
<a class="home t-label" href="index.html">Nic Lee</a>
<div class="links">{nav}<button class="btn" type="button" data-theme-toggle aria-label="Switch to dark theme">Dark</button></div>
</div></nav>
{body}
<footer class="foot"><div class="wrap">
<p class="t-small">&copy; 2026 Nic Lee · formerly published as Nicolas Hogan</p>
<div class="links"><a class="t-small" href="mailto:{EMAIL}">Email</a>{social}</div>
</div></footer>
<script src="{asset_ver('assets/js/site.js')}" defer></script>
</body>
</html>
"""


def pager(slug, pages):
    if slug in WORK_ORDER:
        i = WORK_ORDER.index(slug)
        prev_s = WORK_ORDER[i - 1] if i > 0 else None
        next_s = WORK_ORDER[i + 1] if i + 1 < len(WORK_ORDER) else None
        p = f'<a class="t-label" href="{prev_s}.html">← {pages[prev_s][0]["title"]}</a>' if prev_s else ""
        n = f'<a class="t-label next" href="{next_s}.html">{pages[next_s][0]["title"]} →</a>' if next_s else ""
        return f'<div class="wrap"><nav class="pager" aria-label="Pagination">{p}{n}</nav></div>'

    if slug == "methodology":
        return '<div class="wrap"><nav class="pager" aria-label="Pagination"><a class="t-label" href="research.html">← Research</a></nav></div>'

    return ""


def build():
    pages = {}
    for fn in sorted(os.listdir(SRC)):
        if fn.endswith(".md"):
            front, blocks = parse(os.path.join(SRC, fn))
            pages[front["slug"]] = (front, blocks)

    for slug, (front, blocks) in pages.items():
        if slug == "index":
            continue
        body = (
            f'<main id="main" class="page"><div class="wrap">'
            f'<header class="page"><h1 class="t-title">{html.escape(front["title"])}</h1>'
            f'<p class="t-small">{inline(front.get("subtitle", ""))}</p></header>'
            f'{render_body(blocks, front.get("portrait"))}</div></main>{pager(slug, pages)}'
        )
        write(f"{slug}.html", shell(front, slug, body, f'{front["title"]} · Nic Lee'))

    # Homepage
    front, blocks = pages["index"]
    lede = "".join(f'<p class="t-body">{inline(b)}</p>' for b in blocks)
    body = (
        f'<main id="main"><div class="wrap">'
        f'<header class="top"><h1 class="t-title">{html.escape(front["title"])}</h1>'
        f'<p class="t-small">{inline(front["subtitle"])}</p><div class="lede">{lede}</div></header>'
        f'<div class="grid">{render_cards(WORK_ORDER, pages, lead_first=True)}</div>'
        f'<p class="note t-small i">{CONFIDENTIAL}</p></div></main>'
    )
    write("index.html", shell(front, "index", body, "Nic Lee"))


def write(name, text):
    with open(os.path.join(ROOT, name), "w", encoding="utf-8") as f:
        f.write(text)
    print("wrote", name)


if __name__ == "__main__":
    build()

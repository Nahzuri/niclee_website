# niclee.co

Static personal website for Nic Lee, built for GitHub Pages with plain HTML, CSS, and vanilla JavaScript (no framework, no build step required on GitHub).

## Local Preview & Edit

1. Edit markdown content in `_content/new-site/*.md`.
2. Rebuild all static HTML pages (Python 3 standard library only):
   ```bash
   python3 build.py
   ```
3. Verify links, landmarks, and Visual Style v2.0 tokens:
   ```bash
   python3 scripts/check_site.py
   ```
4. Preview locally:
   ```bash
   python3 -m http.server 8765 --bind 127.0.0.1
   ```
   Open `http://127.0.0.1:8765/`.

## Publish to GitHub Pages

1. Create a GitHub repository (e.g. `niclee.co`) and push this branch:
   ```bash
   git remote add origin https://github.com/<username>/niclee.co.git
   git push -u origin main
   ```
2. In GitHub, open **Settings → Pages**, set **Source** to *Deploy from a branch*, and select `main` / `(root)`.
3. `CNAME` already contains `niclee.co` and `.nojekyll` disables Jekyll processing. At your DNS provider, configure:
   - `A` records for `@`: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `CNAME` record for `www`: `<username>.github.io`
4. Enable **Enforce HTTPS** in GitHub Pages settings once DNS propagates.

## Structure

| Path | Contents |
|---|---|
| `index.html` | Name, thesis statement, and 9-project grid |
| `eden.html`, `aguahoja-iii.html`, `aguahoja-ii.html`, `aguahoja-i.html`, `synthetic-apiary.html`, `virtual-animate.html`, `radiofungi.html`, `avia.html`, `art.html` | Project pages |
| `research.html`, `methodology.html` | Research program, White Paper 01 preview, and Endless Ecosystems methodology |
| `research/what-does-nature-want/` | Staged live preview of White Paper 01 and Technical Appendix |
| `teaching.html`, `about.html` | Teaching record; biography, patents, publications, exhibitions, awards, press, and talks |
| `cv/NicLee_CV.pdf` | Current CV PDF |
| `_content/new-site/*.md`, `build.py` | Markdown sources and zero-dependency static generator |
| `scripts/check_site.py` | Public-safe QA and Visual Style v2.0 validator |
| `assets/css/style.css`, `assets/js/site.js` | Visual Style v2.0 tokens (8 neutrals, 5 type styles, 6 spacings, light/dark), lightbox, lazy video playback |

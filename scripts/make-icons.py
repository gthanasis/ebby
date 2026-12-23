"""The app icons in web/public/icons, drawn from ebby's mark (web/src/components/Logo.tsx).

  uv run --with playwright python scripts/make-icons.py

The coin, with transparent corners, for the favicon and the plain manifest icons. A full square for
the iPhone home screen and Android's maskable icon, which the phone rounds itself.
"""

from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent.parent / "web/public/icons"
# The tide: a faint back wave (the month as it was) and a solid front one (what's left), in the light theme's
# accent and paper colours. The iPhone's icons, including its dark and tinted ones, are the same drawing.
COIN = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><clipPath id="c"><circle cx="32" cy="32" r="30"/></clipPath></defs>
  <circle cx="32" cy="32" r="30" fill="#1f7a5a"/>
  <g clip-path="url(#c)">
    <path d="M0 31.25 C10.6 35.6 21.3 35.6 32 31.25 S53.4 26.9 64 31.25 V64 H0Z" fill="#f6f5f2" fill-opacity=".34"/>
    <path d="M0 38.25 C10.6 33.9 21.3 33.9 32 38.25 S53.4 42.6 64 38.25 V64 H0Z" fill="#f6f5f2"/>
  </g>
</svg>"""

# Full bleed, with a slight top-to-bottom gradient: the waves cross the middle, inside Android's 80% safe zone.
SQUARE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#25875f"/><stop offset="1" stop-color="#1a6c4f"/></linearGradient></defs><rect width="1024" height="1024" fill="url(#bg)"/>
      <path d="M0 500 C170 570 340 570 512 500 S854 430 1024 500 V1024 H0Z" fill="#f6f5f2" fill-opacity="0.34"/>
      <path d="M0 612 C170 542 340 542 512 612 S854 682 1024 612 V1024 H0Z" fill="#f6f5f2"/></svg>"""

ICONS = [("favicon.png", COIN, 64), ("icon-192.png", COIN, 192), ("icon-512.png", COIN, 512),
         ("apple-touch-icon.png", SQUARE, 180), ("icon-maskable-512.png", SQUARE, 512)]

with sync_playwright() as p:
    browser = p.chromium.launch()
    for name, svg, size in ICONS:
        page = browser.new_page(viewport={"width": size, "height": size})
        page.set_content(f'<style>html,body{{margin:0;background:transparent}}svg{{display:block;width:{size}px;height:{size}px}}</style>{svg}')
        page.locator("svg").screenshot(path=str(OUT / name), omit_background=True)
        page.close()
    browser.close()
print("wrote", ", ".join(n for n, _, _ in ICONS))

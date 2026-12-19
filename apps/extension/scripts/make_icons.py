"""Render Circle's toolbar and store icons from the orb drawing.

Usage: python3 scripts/make_icons.py   (needs `pip install playwright` and `playwright install chromium`)

Sizes 16 and 32 use the small face (big eyes, no blush, no shine), as the brand kit requires.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

MAIN, DEEP, SHINE, BLUSH, INK = "#4C8DFF", "#1F55C9", "#CFE0FF", "#FFC2D0", "#0E1A3A"
OUT = Path(__file__).resolve().parent.parent / "public" / "icon"


def orb(size: int) -> str:
    small = size <= 32
    grad = (f'<radialGradient id="g" cx="38%" cy="34%" r="75%"><stop offset="0" stop-color="{SHINE}"/>'
            f'<stop offset=".55" stop-color="{MAIN}"/><stop offset="1" stop-color="{DEEP}"/></radialGradient>')
    if small:
        body = '<circle cx="84" cy="84" r="80" fill="url(#g)"/>'
        face = (f'<ellipse cx="62" cy="82" rx="14" ry="19" fill="{INK}"/>'
                f'<ellipse cx="106" cy="82" rx="14" ry="19" fill="{INK}"/>')
        extra = ""
    else:
        body = '<circle cx="84" cy="84" r="76" fill="url(#g)"/>'
        face = (f'<ellipse cx="70" cy="80" rx="8" ry="11" fill="{INK}"/><ellipse cx="100" cy="80" rx="8" ry="11" fill="{INK}"/>'
                '<circle cx="73" cy="75" r="2.8" fill="#FFF"/><circle cx="103" cy="75" r="2.8" fill="#FFF"/>')
        extra = (f'<path d="M36 64a52 52 0 0 1 30-36" fill="none" stroke="#FFF" stroke-opacity=".6" stroke-width="8" stroke-linecap="round"/>'
                 f'<ellipse cx="52" cy="98" rx="10" ry="6" fill="{BLUSH}" opacity=".6"/>'
                 f'<ellipse cx="116" cy="98" rx="10" ry="6" fill="{BLUSH}" opacity=".6"/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 168 168">'
            f'<defs>{grad}</defs>{body}{extra}{face}</svg>')


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(device_scale_factor=1)
        for size in (16, 32, 48, 96, 128):
            page.set_viewport_size({"width": size, "height": size})
            page.set_content(f'<html><body style="margin:0;background:transparent">{orb(size)}</body></html>')
            page.locator("svg").screenshot(path=str(OUT / f"{size}.png"), omit_background=True)
        browser.close()
    print(f"Icons written to {OUT}")


if __name__ == "__main__":
    main()

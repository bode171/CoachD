"""Erzeugt die fertigen Logo-Dateien aus den Quell-SVGs.

    python tools/build_logo.py

Nur nötig, wenn sich das Logo ändert – die Ergebnisse liegen im Repository.
Braucht Python mit:  pip install fonttools PySide6

1. Der Schriftzug (<text>) in den Quell-SVGs wird mit Inter Bold in Pfade
   umgewandelt → das Logo sieht überall gleich aus, auch ohne installierte Schrift.
2. Daraus werden die PNG-Dateien gerendert:
   web/assets/logo/coachd-logo.png     1440 px, für PDF-Kopf
   web/assets/icons/icon-*.png         PWA (192/512), Apple-Touch-Icon (180),
                                       maskierbares Symbol, 1024 px für `tauri icon`
"""

import re
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
LOGO = ROOT / "web" / "assets" / "logo"
ICONS = ROOT / "web" / "assets" / "icons"
FONT = ROOT / "tools" / "fonts" / "Inter-Bold.ttf"

TEXT_RE = re.compile(r"<text\b(?P<attrs>[^>]*)>(?P<body>.*?)</text>", re.S)
TSPAN_RE = re.compile(r'<tspan\s+fill="(?P<fill>[^"]+)">(?P<text>[^<]*)</tspan>')


def attr(attrs: str, name: str, default: str | None = None) -> str:
    m = re.search(rf'\b{name}="([^"]*)"', attrs)
    if m:
        return m.group(1)
    if default is None:
        raise ValueError(f"Attribut {name} fehlt")
    return default


def _fmt(v: float) -> str:
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


class Outliner:
    def __init__(self, font_path: Path):
        self.font = TTFont(str(font_path))
        self.glyphs = self.font.getGlyphSet()
        self.cmap = self.font.getBestCmap()
        self.hmtx = self.font["hmtx"]
        self.upem = self.font["head"].unitsPerEm

    def width(self, text: str, size: float, tracking: float) -> float:
        scale = size / self.upem
        total = sum(self.hmtx[self.cmap[ord(c)]][0] * scale for c in text)
        return total + tracking * (len(text) - 1)

    def paths(self, runs: list[tuple[str, str]], x: float, baseline: float, size: float,
              tracking: float, anchor: str) -> str:
        scale = size / self.upem
        full = "".join(t for t, _ in runs)
        width = self.width(full, size, tracking)
        cursor = x - (width / 2 if anchor == "middle" else width if anchor == "end" else 0)
        out = []
        for text, fill in runs:
            d = []
            for ch in text:
                name = self.cmap[ord(ch)]
                pen = SVGPathPen(self.glyphs, ntos=_fmt)
                self.glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, cursor, baseline)))
                d.append(pen.getCommands())
                cursor += self.hmtx[name][0] * scale + tracking
            out.append(f'<path fill="{fill}" d="{"".join(d)}"/>')
        return "\n  ".join(out)


def outline_svg(src: Path, dst: Path, outliner: Outliner) -> None:
    svg = src.read_text(encoding="utf-8")

    def replace(m: re.Match) -> str:
        a = m.group("attrs")
        runs = [(t.group("text"), t.group("fill")) for t in TSPAN_RE.finditer(m.group("body"))]
        if not runs:
            runs = [(re.sub(r"<[^>]+>", "", m.group("body")), attr(a, "fill"))]
        return outliner.paths(
            runs,
            x=float(attr(a, "x")),
            baseline=float(attr(a, "y")),
            size=float(attr(a, "font-size")),
            tracking=float(attr(a, "letter-spacing", "0")),
            anchor=attr(a, "text-anchor", "start"),
        )

    result = TEXT_RE.sub(replace, svg)
    result = result.replace("<svg ", "<!-- Erzeugt von tools/build_logo.py – nicht von Hand bearbeiten -->\n<svg ", 1)
    dst.write_text(result, encoding="utf-8")
    print(f"  {dst.relative_to(ROOT)}")


def render_pngs() -> None:
    from PySide6.QtCore import QRectF, Qt
    from PySide6.QtGui import QColor, QGuiApplication, QImage, QLinearGradient, QPainter
    from PySide6.QtSvg import QSvgRenderer

    app = QGuiApplication(sys.argv)  # noqa: F841

    def render(svg: Path, width: int, out: Path, background: bool = False, inset: float = 0.0) -> None:
        renderer = QSvgRenderer(str(svg))
        box = renderer.viewBoxF()
        height = round(width * box.height() / box.width())
        image = QImage(width, height, QImage.Format.Format_ARGB32)
        image.fill(Qt.GlobalColor.transparent)
        p = QPainter(image)
        p.setRenderHints(QPainter.RenderHint.Antialiasing | QPainter.RenderHint.SmoothPixmapTransform)
        if background:  # Apple-Touch-Icon / maskierbar: volle Fläche, heller Verlauf
            grad = QLinearGradient(0, 0, 0, height)
            grad.setColorAt(0, QColor("#FFFFFF"))
            grad.setColorAt(1, QColor("#ECECF0"))
            p.fillRect(0, 0, width, height, grad)
        m = width * inset
        renderer.render(p, QRectF(m, m * height / width, width - 2 * m, height - 2 * m * height / width))
        p.end()
        image.save(str(out))
        print(f"  {out.relative_to(ROOT)}  {width}×{height}")

    icon = LOGO / "coachd-icon.svg"
    render(LOGO / "coachd-logo.svg", 1440, LOGO / "coachd-logo.png")
    render(icon, 1024, ICONS / "icon-1024.png")
    render(icon, 512, ICONS / "icon-512.png")
    render(icon, 192, ICONS / "icon-192.png")
    render(icon, 32, ICONS / "favicon-32.png")
    render(icon, 180, ICONS / "apple-touch-icon.png", background=True, inset=0.12)
    render(icon, 512, ICONS / "icon-maskable-512.png", background=True, inset=0.2)


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    outliner = Outliner(FONT)
    print("SVG (Schrift → Pfade):")
    outline_svg(LOGO / "coachd-logo-src.svg", LOGO / "coachd-logo.svg", outliner)
    outline_svg(LOGO / "coachd-icon-src.svg", LOGO / "coachd-icon.svg", outliner)
    print("PNG:")
    render_pngs()


if __name__ == "__main__":
    main()

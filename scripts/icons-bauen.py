#!/usr/bin/env python3
"""Baut alle Symbole von Education aus einer Zeichnung.

Eine Quelle, alle Ausgaben: Web (Favicon, PWA, Apple) und Desktop
(EXE-Symbol), dazu das Manifest.

    python3 scripts/icons-bauen.py

Motiv: ein aufgeschlagenes Buch, zwei Seiten mit Zeilen. Dieselbe Zeichnung in
jeder Größe; bei 32 Pixeln fallen die Zeilen weg, sonst verschmieren sie.

Farben aus `src/design/farben.css`: Schieferblau `--accent` als Fläche hell
nach dunkel, das Motiv in `--on-accent` (Tinte), die Zeilen in `--accent-ink`.

Das Skript ist idempotent: zweimal laufen erzeugt dieselben Bytes.

Nach einem neuen Symbol den Stempel in `index.html` hochziehen (`?v=…` an Favicon, Apple-Touch und Manifest), sonst liefert der
Browser-Cache bis zu 30 Tage das alte Bild aus.
"""
from __future__ import annotations

import json
import pathlib

from PIL import Image, ImageDraw

WURZEL = pathlib.Path(__file__).resolve().parent.parent
PUBLIC = WURZEL / "public"
DESKTOP = WURZEL / "desktop"
TWA = WURZEL / "twa"
RES = TWA / "app" / "src" / "main" / "res"

# --- Marke „Indigo" (OKLCH H 285, umgerechnet nach sRGB) --------------------
AKZENT = (0x5E, 0x48, 0xC8)  # --accent, oklch(0.50 0.19 285)
AKZENT_HELL = (0x3F, 0x2A, 0x92)  # --accent-ink, oklch(0.38 0.16 285)
TINTE = (0xFB, 0xFA, 0xFF)  # --on-accent, kein reines Weiß
OBEN = (0x73, 0x61, 0xE4)  # Fläche oben, oklch(0.58 0.19 285)
UNTEN = (0x49, 0x31, 0xA8)  # Fläche unten, oklch(0.42 0.18 285)

HINTERGRUND = (0x16, 0x16, 0x1E)  # --surface dunkel (Splash, Store)
RADIUS = 88
SS = 4  # Supersampling: 4x zeichnen, einmal sauber runterskalieren

DICHTEN = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}

FARBEN = {"tinte": TINTE, "hell": AKZENT_HELL, "akzent": AKZENT, "weiss": (255, 255, 255)}

# Motiv in 512er Koordinaten. „gross" und „klein" (Favicon, Badge) getrennt,
# weil bei 32 Pixeln nur wenige Formen lesbar bleiben.
TEILE = [
    {"art": "poly", "p": [[84, 176], [242, 146], [242, 384], [84, 356]], "f": "tinte"},
    {"art": "poly", "p": [[270, 146], [428, 176], [428, 356], [270, 384]], "f": "tinte"},
    {"art": "linie", "x1": 118, "y1": 216, "x2": 206, "y2": 204, "d": 12, "f": "hell"},
    {"art": "linie", "x1": 118, "y1": 262, "x2": 206, "y2": 252, "d": 12, "f": "hell"},
    {"art": "linie", "x1": 118, "y1": 308, "x2": 206, "y2": 300, "d": 12, "f": "hell"},
    {"art": "linie", "x1": 306, "y1": 204, "x2": 394, "y2": 216, "d": 12, "f": "hell"},
    {"art": "linie", "x1": 306, "y1": 252, "x2": 394, "y2": 262, "d": 12, "f": "hell"},
    {"art": "linie", "x1": 306, "y1": 300, "x2": 394, "y2": 308, "d": 12, "f": "hell"},
]
TEILE_KLEIN = [
    {"art": "poly", "p": [[62, 168], [240, 130], [240, 392], [62, 360]], "f": "tinte"},
    {"art": "poly", "p": [[272, 130], [450, 168], [450, 360], [272, 392]], "f": "tinte"},
]

NAME = "Education"
KURZ = "Bildung"
BESCHREIBUNG = "Unterrichtsplanung und Materialien an einem Ort."
MIT_ANDROID = True


def _mische(a, b, t: float):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def flaeche(groesse: int) -> Image.Image:
    """Diagonaler Verlauf: oben links Licht, unten rechts tiefer Ton."""
    grund = Image.new("RGB", (groesse, groesse))
    pixel = grund.load()
    assert pixel is not None
    for y in range(groesse):
        for x in range(0, groesse, 4):
            t = ((x / groesse) * 0.35 + (y / groesse) * 0.65) ** 0.9
            farbe = _mische(OBEN, UNTEN, t)
            for dx in range(4):
                if x + dx < groesse:
                    pixel[x + dx, y] = farbe
    return grund


def _strich(d: ImageDraw.ImageDraw, x0: float, y0: float, x1: float, y1: float,
            dicke: float, farbe) -> None:
    """Linie mit runden Enden (PIL kennt keine caps)."""
    d.line([(x0, y0), (x1, y1)], fill=farbe, width=max(1, round(dicke)))
    r = dicke / 2
    for (x, y) in ((x0, y0), (x1, y1)):
        d.ellipse([x - r, y - r, x + r, y + r], fill=farbe)


def _zeichnen(d: ImageDraw.ImageDraw, teile, faktor: float, einfarbig=None) -> None:
    for teil in teile:
        farbe = FARBEN[teil["f"]]
        if einfarbig is not None:
            farbe = einfarbig
        art = teil["art"]
        if art == "linie":
            _strich(d, teil["x1"] * faktor, teil["y1"] * faktor,
                    teil["x2"] * faktor, teil["y2"] * faktor,
                    teil["d"] * faktor, farbe)
        elif art == "kreis":
            r = teil["r"] * faktor
            x, y = teil["x"] * faktor, teil["y"] * faktor
            d.ellipse([x - r, y - r, x + r, y + r], fill=farbe)
        elif art == "ring":
            r = teil["r"] * faktor
            x, y = teil["x"] * faktor, teil["y"] * faktor
            d.ellipse([x - r, y - r, x + r, y + r],
                      outline=farbe, width=max(1, round(teil["d"] * faktor)))
        elif art == "rect":
            x, y = teil["x"] * faktor, teil["y"] * faktor
            d.rounded_rectangle(
                [x, y, x + teil["w"] * faktor, y + teil["h"] * faktor],
                radius=teil.get("r", 0) * faktor, fill=farbe,
            )
        elif art == "poly":
            d.polygon([(px * faktor, py * faktor) for px, py in teil["p"]], fill=farbe)
        else:
            raise ValueError(f"unbekannte Form: {art}")


def motiv(anteil: float = 0.76, klein: bool = False, weiss: bool = False) -> Image.Image:
    """Motiv als eigene Ebene (transparent), auf `anteil` der Kantenlänge."""
    seite = round(512 * SS)
    ebene = Image.new("RGBA", (seite, seite), (0, 0, 0, 0))
    ziel = round(seite * anteil)
    teil_ebene = Image.new("RGBA", (ziel, ziel), (0, 0, 0, 0))
    _zeichnen(
        ImageDraw.Draw(teil_ebene),
        TEILE_KLEIN if klein else TEILE,
        ziel / 512,
        (255, 255, 255) if weiss else None,
    )
    versatz = (seite - ziel) // 2
    ebene.alpha_composite(teil_ebene, (versatz, versatz))
    return ebene


def icon(anteil: float = 0.76, rand: bool = True, klein: bool = False) -> Image.Image:
    """Vollständiges Symbol in 512 px."""
    seite = round(512 * SS)
    bild = Image.new("RGBA", (seite, seite), (0, 0, 0, 0))
    maske = Image.new("L", (seite, seite), 0)
    md = ImageDraw.Draw(maske)
    if rand:
        md.rounded_rectangle([0, 0, seite - 1, seite - 1], radius=RADIUS * SS, fill=255)
    else:
        md.rectangle([0, 0, seite, seite], fill=255)
    bild.paste(flaeche(seite).convert("RGBA"), (0, 0), maske)
    if rand:
        ImageDraw.Draw(bild).rounded_rectangle(
            [5 * SS, 5 * SS, seite - 5 * SS, seite - 5 * SS],
            radius=(RADIUS - 4) * SS,
            outline=(255, 255, 255, 52),
            width=2 * SS,
        )
    bild.alpha_composite(motiv(anteil, klein=klein))
    return bild


def speichern(bild: Image.Image, ziel: pathlib.Path, groesse: int, vollton=None) -> None:
    """PNG schreiben; mit `vollton` bleibt eine einfarbige Fassung einfarbig."""
    ziel.parent.mkdir(parents=True, exist_ok=True)
    klein = bild.resize((groesse, groesse), Image.LANCZOS)
    if vollton is not None:
        alpha = klein.getchannel("A")
        klein = Image.new("RGBA", (groesse, groesse), vollton + (0,))
        klein.putalpha(alpha)
    klein.save(ziel, "PNG", optimize=True)
    print(f"{ziel.relative_to(WURZEL)}  {groesse}x{groesse}")


def _f(v: float) -> str:
    return f"{v:.1f}".rstrip("0").rstrip(".")


def _hex(farbe) -> str:
    return "#%02x%02x%02x" % farbe


def _svg_motiv(teile, faktor: float) -> list[str]:
    """Dieselbe Zeichnung als SVG-Elemente."""
    stuecke: list[str] = []
    for teil in teile:
        farbe = _hex(FARBEN[teil["f"]])
        art = teil["art"]
        if art == "linie":
            stuecke.append(
                f'    <path d="M{_f(teil["x1"] * faktor)} {_f(teil["y1"] * faktor)}'
                f'L{_f(teil["x2"] * faktor)} {_f(teil["y2"] * faktor)}"'
                f' stroke="{farbe}" stroke-width="{_f(teil["d"] * faktor)}"'
                ' stroke-linecap="round"/>'
            )
        elif art == "kreis":
            stuecke.append(
                f'    <circle cx="{_f(teil["x"] * faktor)}" cy="{_f(teil["y"] * faktor)}"'
                f' r="{_f(teil["r"] * faktor)}" fill="{farbe}"/>'
            )
        elif art == "ring":
            stuecke.append(
                f'    <circle cx="{_f(teil["x"] * faktor)}" cy="{_f(teil["y"] * faktor)}"'
                f' r="{_f(teil["r"] * faktor)}" fill="none" stroke="{farbe}"'
                f' stroke-width="{_f(teil["d"] * faktor)}"/>'
            )
        elif art == "rect":
            stuecke.append(
                f'    <rect x="{_f(teil["x"] * faktor)}" y="{_f(teil["y"] * faktor)}"'
                f' width="{_f(teil["w"] * faktor)}" height="{_f(teil["h"] * faktor)}"'
                f' rx="{_f(teil.get("r", 0) * faktor)}" fill="{farbe}"/>'
            )
        elif art == "poly":
            punkte = " ".join(f"{_f(px * faktor)},{_f(py * faktor)}" for px, py in teil["p"])
            stuecke.append(f'    <polygon points="{punkte}" fill="{farbe}"/>')
        else:
            raise ValueError(f"unbekannte Form: {art}")
    return stuecke


def svg(klein: bool = False) -> str:
    """Dieselbe Geometrie als SVG — für icon.svg und favicon.svg."""
    teile = TEILE_KLEIN if klein else TEILE
    kanten = 512
    innen = 0.76 if not klein else 0.84
    versatz = kanten * (1 - innen) / 2
    zeilen = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {kanten} {kanten}"'
        f' width="{kanten}" height="{kanten}">',
        "  <defs>",
        '    <linearGradient id="grund" x1="0" y1="0" x2="0.55" y2="1">',
        f'      <stop offset="0" stop-color="{_hex(OBEN)}"/>',
        f'      <stop offset="1" stop-color="{_hex(UNTEN)}"/>',
        "    </linearGradient>",
        "  </defs>",
        f'  <rect width="{kanten}" height="{kanten}" rx="{RADIUS}" fill="url(#grund)"/>',
        f'  <rect x="4" y="4" width="{kanten - 8}" height="{kanten - 8}"'
        f' rx="{RADIUS - 4}" fill="none" stroke="#ffffff" stroke-opacity="0.2"'
        ' stroke-width="2"/>',
        f'  <g transform="translate({_f(versatz)} {_f(versatz)}) scale({_f(innen)})">',
    ]
    zeilen += _svg_motiv(teile, 1.0)
    zeilen += ["  </g>", "</svg>"]
    return "\n".join(zeilen) + "\n"


def manifest_schreiben() -> None:
    """Bestehende Angaben behalten, nur Farben und Symbole nachziehen."""
    pfad = PUBLIC / "manifest.webmanifest"
    daten = json.loads(pfad.read_text(encoding="utf-8"))
    daten["name"] = daten.get("name") or NAME
    daten["short_name"] = daten.get("short_name") or KURZ
    daten["background_color"] = _hex(HINTERGRUND)
    daten["theme_color"] = _hex(HINTERGRUND)
    daten["icons"] = [
        {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "/icon-maskable-192.png", "sizes": "192x192", "type": "image/png",
         "purpose": "maskable"},
        {"src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png",
         "purpose": "maskable"},
        {"src": "/apple-touch-icon.png", "sizes": "180x180", "type": "image/png"},
    ]
    pfad.write_text(json.dumps(daten, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("public/manifest.webmanifest")


def android_bauen() -> None:
    rund = icon(anteil=0.76)
    randlos = icon(anteil=0.62, rand=False)
    vordergrund = motiv(0.62)
    einfarbig = motiv(0.62, weiss=True)
    benachrichtigung = motiv(0.9, klein=True, weiss=True)
    splash = icon(anteil=0.6, rand=False)
    grund = flaeche(round(512 * SS)).convert("RGBA")

    for dichte, faktor in DICHTEN.items():
        speichern(rund, RES / f"mipmap-{dichte}" / "ic_launcher.png", round(48 * faktor))
        speichern(randlos, RES / f"mipmap-{dichte}" / "ic_maskable.png", round(48 * faktor))
        speichern(vordergrund, RES / f"mipmap-{dichte}" / "ic_foreground.png",
                  round(108 * faktor))
        speichern(einfarbig, RES / f"mipmap-{dichte}" / "ic_monochrome.png",
                  round(108 * faktor), vollton=(255, 255, 255))
        speichern(grund, RES / f"mipmap-{dichte}" / "ic_background.png", round(108 * faktor))
        speichern(splash, RES / f"drawable-{dichte}" / "splash.png", round(300 * faktor))
        speichern(benachrichtigung, RES / f"drawable-{dichte}" / "ic_notification_icon.png",
                  round(24 * faktor), vollton=(255, 255, 255))

    adaptive = [
        '<?xml version="1.0" encoding="utf-8"?>',
        "<!-- Drei Ebenen aus scripts/icons-bauen.py: Grund, Vordergrund, einfarbig. -->",
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">',
        '    <background android:drawable="@mipmap/ic_background" />',
        '    <foreground android:drawable="@mipmap/ic_foreground" />',
        '    <monochrome android:drawable="@mipmap/ic_monochrome" />',
        "</adaptive-icon>",
    ]
    ziel = RES / "mipmap-anydpi-v26" / "ic_launcher.xml"
    ziel.parent.mkdir(parents=True, exist_ok=True)
    ziel.write_text("\n".join(adaptive) + "\n", encoding="utf-8")
    print(ziel.relative_to(WURZEL))

    farben = [
        '<?xml version="1.0" encoding="utf-8"?>',
        "<resources>",
        "    <!-- Nur der Shortcut-Hintergrund; colorPrimary und Verwandte kommen aus",
        "         build.gradle (resValue) — doppelt gesetzt waere es ein Baufehler. -->",
        f'    <color name="shortcut_background">{_hex(OBEN)}</color>',
        "</resources>",
    ]
    ziel = RES / "values" / "colors.xml"
    ziel.write_text("\n".join(farben) + "\n", encoding="utf-8")
    print(ziel.relative_to(WURZEL))



def twa_manifest_anpassen() -> None:
    """Farben und Symbol-Verweise der Android-Vorlage nachziehen (`twa/twa-manifest.json`)."""
    pfad = TWA / "twa-manifest.json"
    if not pfad.exists():
        return
    daten = json.loads(pfad.read_text(encoding="utf-8"))
    dunkel = _hex(HINTERGRUND)
    daten["themeColor"] = dunkel
    daten["themeColorDark"] = dunkel
    daten["navigationColor"] = dunkel
    daten["navigationColorDark"] = dunkel
    daten["backgroundColor"] = dunkel
    host = daten.get("host", "")
    if host:
        daten["iconUrl"] = f"https://{host}/icon-512.png"
        daten["maskableIconUrl"] = f"https://{host}/icon-maskable-512.png"
    pfad.write_text(json.dumps(daten, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("twa/twa-manifest.json")

def main() -> None:
    web = {
        "icon-192.png": (icon(anteil=0.76), 192),
        "icon-512.png": (icon(anteil=0.76), 512),
        "icon-maskable-192.png": (icon(anteil=0.62, rand=False), 192),
        "icon-maskable-512.png": (icon(anteil=0.62, rand=False), 512),
        "apple-touch-icon.png": (icon(anteil=0.68, rand=False), 180),
        "favicon-32.png": (icon(anteil=0.84, klein=True), 32),
        "favicon-16.png": (icon(anteil=0.88, klein=True), 16),
    }
    for name, (bild, groesse) in web.items():
        speichern(bild, PUBLIC / name, groesse)

    (PUBLIC / "icon.svg").write_text(svg(), encoding="utf-8")
    (PUBLIC / "favicon.svg").write_text(svg(klein=True), encoding="utf-8")
    print("public/icon.svg, public/favicon.svg")

    speichern(icon(anteil=0.76), DESKTOP / "icon.png", 512)
    speichern(icon(anteil=0.76), TWA / "store_icon.png", 512)

    manifest_schreiben()
    twa_manifest_anpassen()
    if MIT_ANDROID:
        android_bauen()
    print("Symbole gebaut")


if __name__ == "__main__":
    main()

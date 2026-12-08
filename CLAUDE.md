# CoachD – Hinweise für die Arbeit am Code

- Eishockey-Trainingsplaner für Windows und iPad, offline. Spezifikation: `CoachD-Projektbeschreibung.md` auf dem Desktop des Nutzers.
- **Ein Web-Code in `web/`**: reines HTML/CSS/JS mit ES-Modulen, **keine Build-Kette, keine npm-Abhängigkeiten zur Laufzeit**. Windows-Hülle Tauri 2 (`src-tauri/`), iPad als PWA über GitHub Pages.
- Alles muss auf beiden laufen: Safari/WebKit auf dem iPad **und** WebView2 (Chromium) auf Windows. Eingabe immer über Pointer Events (Maus, Finger, Pencil mit `pressure`). Keine Hover-only-Bedienung; Tippflächen auf Touch ≥ 44 px.
- Name immer „CoachD“ (großes D, kein Apostroph). Nur Eishockey.
- UI-Texte Deutsch, Hockey-Fachbegriffe Englisch (Drill, Plan, Breakout, Forecheck, Coaching Points, Neutral Zone, Shot, Crease …). Nutzer werden geduzt.
- Design im Apple-Website-Stil. Farben/Maße nur über CSS-Variablen aus `web/css/app.css` (`--accent` #0A64D6, `--accent-light` #4DA3FF). Schrift Inter (mitgeliefert).
- Dark Mode: jede neue Farbe als Variable in `:root` **und** in `:root[data-theme="dark"]` anlegen. Die Eisfläche (SVG) bleibt in beiden Modi hell.
- Bausteine aus `web/js/ui.js` verwenden; Nutzertexte immer mit `esc()` ins HTML.
- Symbole als SVG-Pfade in `web/js/icons.js` (24×24, Strich 1,75, `currentColor`).
- Logo: `*-src.svg` bearbeiten, dann `python tools/build_logo.py` (fonttools + PySide6) – erzeugt Pfad-SVGs und PNGs.
- Neue Dateien in `FILES` in `web/sw.js` eintragen, sonst fehlen sie offline. Version an drei Stellen pflegen (siehe README).
- Der Keygen-Geheimschlüssel kommt nie ins Repository.

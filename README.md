# CoachD

Eishockey-Trainingsplaner für **Windows und iPad** – Drills zeichnen (auch mit Apple Pencil),
Plans zusammenstellen, als PDF drucken. Komplett offline. Oberfläche Deutsch, Hockey-Fachbegriffe Englisch.

## Technik

Ein gemeinsamer Web-Code in `web/` – reines HTML, CSS und JavaScript (ES-Module), **ohne Build-Kette**.

| Plattform | Verpackung | Build |
|---|---|---|
| Windows | **Tauri 2** (nutzt WebView2), Installer `.exe` | GitHub Actions → `windows.yml` |
| iPad | **PWA**, offline per Service Worker | GitHub Actions → `pages.yml` (GitHub Pages) |

## Lokal ansehen

Irgendein lokaler Webserver auf den Ordner `web/`, z. B.:

```powershell
python -m http.server 5173 --directory web
```

Dann <http://localhost:5173> öffnen. Der Service Worker ist auf `localhost` absichtlich aus,
damit Änderungen sofort sichtbar sind.

## Auf dem iPad installieren

1. <https://bode171.github.io/CoachD/> in **Safari** öffnen.
2. Teilen-Symbol → **Zum Home-Bildschirm**.
3. CoachD vom Home-Bildschirm starten – ab dann läuft es auch ohne Internet.

## Aufbau

```
web/                     der gesamte App-Code (Windows + iPad)
  index.html             App-Rahmen
  css/app.css            Design-System: Farben, Maße, Schrift, Bausteine
  js/main.js             Start, Navigation
  js/pages.js            Seiten-Übersicht, Plans, Einstellungen
  js/library-page.js     Drill-Bibliothek: Suche, kombinierte Filter, Sortierung
  js/tags-page.js        Bereich Tags & Teams
  js/taxonomy.js         Tags, Gruppen, Teams, Nutzung von Drills in Plans
  js/plan/model.js       Plan-Datenmodell, Vorlagen, Zeiten, Goalie-Check
  js/plan/plans-page.js  Plan-Liste (Plans und Vorlagen), „Neuer Plan“
  js/plan/editor.js      Plan-Editor: Felder, Drag & Drop, Minuten, Goalie-Check
  js/doc-session.js      Sichern / Sichern als …, Nachfrage beim Verlassen, Notfall-Entwurf
  js/drill/background.js Hintergrundbilder (Drill-Bild aus CoachThem), aufrecht eingepasst
  js/exchange.js         .drill/.plan-Dateien: verschlüsselt (AES-GCM), Teilen, Import mit Abgleich
  js/backup.js           Sicherung (.coachd) aller Drills, Plans, Tags, Teams; Wiederherstellen (ergänzen/ersetzen)
  js/pdf/writer.js       eigener PDF-Schreiber (Vektor, Helvetica, JPEG-Logo)
  js/pdf/svg-to-pdf.js   SVG-Seiten → PDF-Zeichenbefehle
  js/pdf/layout.js       A4-Seiten: Kopfzeile, 1/2/3 Drills pro Seite, Hoch/Quer automatisch
  js/pdf/export.js       Export-Dialog mit Vorschau, Sichern und Teilen
  js/pdf/reader.js       eigener PDF-Leser (Objekte, Flate, Text mit Position, Bilder)
  js/coachthem.js        CoachThem-PDF auswerten: Plan (Balken = Drill) oder einzelner Drill; Key Points, Symbole → X/O/C/D/F
  js/coachthem-import.js Vorschau-Dialog und Anlegen von Plan und Drills
  js/license.js          Lizenz: ID, Code prüfen, Ablauf, Uhr-Schutz, Nur-Lesen-Modus
  js/ed25519.js          Ed25519-Prüfung (BigInt + WebCrypto SHA-512)
  js/ui.js               Bausteine (Button, Chips, Karte, leerer Zustand, Toast)
  js/icons.js            schlanke Linien-Symbole
  js/platform.js         Erkennung Windows-App / iPad / Browser, Speicher
  js/version.js          Versionsnummer
  js/store.js            lokale Datenbank (IndexedDB, Version 2)
  js/theme.js            Hell / Dunkel / Wie das System (lädt vor allem anderen)
  js/drill/model.js      Datenmodell eines Drills (= Inhalt der .drill-Dateien)
  js/drill/rink.js       Eisfläche (IIHF 60 × 30 m), Ausschnitte, Hoch/Quer
  js/drill/render.js     Spieler, Objekte, Linienarten als SVG (Editor, Vorschau, PDF)
  js/drill/geometry.js   Glätten und Formen der Linien
  js/drill/ink.js        Freihand (Pencil-Druck), Vorschlag der Linienart, Umwandlung
  js/drill/editor.js     Drill-Editor (Werkzeuge, Zeiger, Rückgängig, Details)
  css/editor.css         Aussehen des Editors
  css/library.css        Bibliothek, Tags & Teams, Formular-Dialoge
  css/plan.css           Plan-Liste und Plan-Editor
  css/pdf.css            PDF-Export (Vorschau)
  sw.js                  Offline-Speicher für die PWA
  manifest.webmanifest   PWA-Beschreibung
  assets/logo/           Logo + App-Symbol (SVG, *-src.svg = Quelle mit Schrift)
  assets/icons/          PNG-Symbole für iPad/PWA und Tauri
  assets/fonts/          Inter (SIL Open Font License)
src-tauri/               Windows-Hülle (Rust/Tauri)
tools/build_logo.py      Logo: Schrift → Pfade, PNG-Symbole erzeugen
keygen/                  CoachD-Keygen (nur für Dennis): CoachD-Keygen.bat startet das Fenster
  lizenz.py              Ed25519-Signatur, ID- und Code-Format (Gegenstück: web/js/license.js)
  coachd_keygen.py       Fenster: Code erzeugen, Tabelle aller Lizenzen, CSV, Schlüssel sichern
```

Der geheime Keygen-Schlüssel liegt in `%APPDATA%\CoachD-Keygen\geheimer-schluessel.coachd-key`
(nie im Projekt, nie auf GitHub). Sicherung über „Schlüssel sichern …“ im Keygen, z. B. auf einen
USB-Stick. Der passende öffentliche Schlüssel steht in `web/js/license.js` (`PUBLIC_KEY`).

**Sperrliste:** Im Keygen eine Lizenz auswählen → „Sperren …“. Der Keygen
lädt dann die signierte `web/sperrliste.json` (nur Hashes der IDs) selbst auf GitHub hoch und zeigt an,
ob sie online ist. CoachD holt sie, sobald Internet da ist, und schaltet gesperrte Geräte auf Nur-Lesen.
Windows holt sie über `REVOCATION_URL` in `web/js/license.js`
(<https://bode171.github.io/CoachD/sperrliste.json>).

## Daten und Updates

Drills und Plans liegen in der App-Datenbank, getrennt vom Programm:

- **Windows:** `%LOCALAPPDATA%\app.coachd.desktop\EBWebView`. Ein Update (neuer Installer drüber)
  ersetzt nur das Programm in `%LOCALAPPDATA%\CoachD`; die Daten bleiben, ab 1.5.1 auch
  beim Deinstallieren (ganz entfernen: den Ordner `app.coachd.desktop` von Hand löschen). Den `identifier` in
  `tauri.conf.json` nie ändern, sonst findet die App ihre Daten nicht mehr.
- **iPad:** Updates kommen über den Service Worker und lassen die Daten in Ruhe. Weg sind sie nur,
  wenn man CoachD vom Home-Bildschirm löscht.
- **Sicherung:** Einstellungen → Sicherung → „Sicherung erstellen …“ speichert alles in eine
  `.coachd`-Datei an einem Ort deiner Wahl (Windows: Speichern-Dialog; iPad: „In Dateien sichern“).
  „Wiederherstellen …“ ergänzt (Neueres gewinnt) oder ersetzt alles.

## Neue Version

Versionsnummer an vier Stellen erhöhen: `web/js/version.js`, `CACHE` in `web/sw.js`,
`src-tauri/tauri.conf.json` (+ `Cargo.toml`). Neue Dateien in `FILES` in `web/sw.js` eintragen.

## Bau-Reihenfolge

1. ✅ Grundgerüst (Web-App, PWA, Tauri-Hülle), Design, Logo-Dateien
2. ✅ Drill-Editor mit Eisflächen, Spieler-Symbolen und Linien (Maus, Finger, Pencil)
3. ✅ Goalie-Werkzeuge (Crease-Zoom, Net Front, Hybrid, Tor-Frontansicht, Positionen, Schütze/Marker/Schussziele, Goalie-Linien), Tor mit Po-Form, Mini-Tor, Puck-Haufen, Mini-Bande
4. ✅ Apple Pencil: Freihand-Linien mit Druck, Umwandlung in saubere Linien mit Vorschlag, Zoom mit zwei Fingern
5. ✅ Drill-Bibliothek mit Tags & Teams (Gruppen, Farben, Zusammenführen, kombinierte Filter, Nutzung)
   – dazu: Dark Mode (Einstellungen › Darstellung), Eisfläche bleibt hell
6. ✅ Plans: Drag & Drop aus der Bibliothek (auch per Finger am Griff), Minuten und Gesamtzeit, Vorlagen, Goalie-Check
7. ✅ PDF-Export (A4, Vektor, Layout automatisch oder 1/2/3 pro Seite, Teilen-Menü am iPad); dazu „Sichern“ und „Sichern als …“ für Drills und Plans
8. ✅ Austausch-Dateien .drill/.plan (verschlüsselt, Plan nimmt Drills und Tags mit, „Ersetzen“ / „Als Kopie behalten“), Teilen-Menü am iPad, Doppelklick unter Windows (noch ungetestet, braucht den ersten Windows-Build)
9. ✅ CoachThem-Import: Drill-Bild als Hintergrund; Plan-PDF (Name, Datum, Beginn, Dauer, Drills mit Minuten, Beschreibung, Key Points → Coaching Points, Zeichnung als Bild) mit Vorschau zum Korrigieren und „Vorhandenen Drill verwenden“
10. ✅ Lizenz-System (Rechner-/Installations-ID, Ed25519-Code, Ablauf + Erinnerung 30 Tage vorher, Schutz gegen Zurückstellen der Uhr, Nur-Lesen-Modus) + Keygen (Windows, `keygen/`)
11. ✅ Installer (Windows) + Veröffentlichung: GitHub-Repo `bode171/CoachD`, iPad über GitHub Pages, Windows-Build per Actions (Release bei Tag `v…`), Sperrliste online

**Version 1.1.0:** Rückwärts als ineinandergreifende C-Cuts; Sicherung aller Daten in eine `.coachd`-Datei (Ordner frei wählbar) und Wiederherstellen

**Version 1.1.1:** Behoben: Drills mit einer sehr kurzen Backwards-Linie ließen sich nicht mehr öffnen.

**Version 1.1.2:** Behoben: Drills mit ungesicherten Änderungen (Entwurf) ließen sich nicht mehr öffnen.

**Version 1.1.3:** CoachThem-Import liest jetzt auch einzelne Drill-PDFs (Name, Zeichnung, Description, Key Points) und legt daraus einen Drill an.

**Version 1.2.0:** Textfelder im Drill (5 Größen, wahlweise mit weißem Kasten, Doppeltippen zum Bearbeiten); Backwards schmäler und neu „Backwards mit Puck“ (C-Cuts mit Punktreihe); Mehrfachauswahl in der Drill-Bibliothek, um vielen Drills auf einmal Tags zuzuweisen oder zu entfernen.

**Version 1.3.0:** Plan-Editor: große Vorschau der Drills in der Liste (Maus darüber, auf dem iPad antippen, dort mit „Zum Plan hinzufügen“) und ein verschiebbarer Balken zwischen Plan und Drill-Liste; die Breite wird gemerkt.

**Version 1.5.2:** Plan-Editor: Drill-Liste rechts lässt sich nach Tags filtern. iPad/WebApp: Updates kommen immer vollständig an (nie gemischte Stände), CoachD startet dafür von selbst neu – nicht in einem offenen Drill oder Plan.

**Version 1.5.1:** Der Windows-Installer fragt nicht mehr nach dem Deinstallieren der alten Version, und beim Deinstallieren gibt es kein Löschen der Daten mehr (eigene Vorlage `src-tauri/installer.nsi`, passend zur festen Tauri-CLI-Version im Workflow).

**Version 1.5.0:** Tags auch für Plans und Vorlagen (dieselben wie bei Drills): im Plan setzen, filtern, per Mehrfachauswahl zuweisen. Im Plan „Hinzufügen“: Drills und andere Plans suchen (Text, Tags), groß ansehen und übernehmen. Schussziele als kleines Tor im Drill und im Plan. Druck: 4 oder 6 Drills pro Seite oder alles auf 1 Seite; in der Druckvorschau lassen sich die Drills selbst anordnen (verschieben, tauschen, Größe ziehen).

**Version 1.4.1:** Automatische Sicherung unter Windows (`Dokumente\CoachD-Sicherungen`, eine Datei pro Tag; bei leerer Bibliothek Angebot zum Wiederherstellen); Installer sichert die Daten vor dem Update und fragt nach, bevor er sie beim Deinstallieren löscht.

**Version 1.4.0:** Zeichnen in Schwarz, Blau, Rot und Grün (auch Spieler); F und D ohne Nummer; Mini-Banden (Teile von 2,5 m) in einem Zug beliebig lang ziehen, voll in dunklem Orange-Rot; Reifen mit Profil; eigenes Branding (Überschrift, Logo) für PDF und Druck, direkt im PDF-/Druckfenster mit großer Vorschau; Lösch-Kreuz direkt am ausgewählten Element; Freihand und Linien werden beim Stillhalten gerade; „Speichern unter“ für PDF, Drills und Plans (merkt sich den Ordner); Drucken-Symbol.

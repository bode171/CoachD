"""CoachD-Keygen – Freischaltcodes für CoachD erzeugen (nur für Dennis, nie weitergeben).

Start: CoachD-Keygen.bat (Fenster) oder auf der Kommandozeile:
  python coachd_keygen.py --init                       geheimen Schlüssel anlegen
  python coachd_keygen.py --pubkey                     öffentlichen Schlüssel zeigen
  python coachd_keygen.py --issue NAME ID [--until JJJJ-MM-TT | --forever] [--no-record]
  python coachd_keygen.py --revoke ID | --unrevoke ID  ID sperren / entsperren (veröffentlicht die Sperrliste)
  python coachd_keygen.py --write-list                 Sperrliste neu schreiben und veröffentlichen

Der geheime Schlüssel liegt in %USERPROFILE%\\CoachD-Keygen – NIE im Projektordner oder auf GitHub.
(Nicht unter %APPDATA%: Store-Apps bekommen dort einen eigenen, umgeleiteten Ordner.)
Sicherung: Knopf „Schlüssel sichern …“ (z. B. auf einen USB-Stick).
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lizenz  # noqa: E402

DATA_DIR = Path.home() / 'CoachD-Keygen'
LEGACY_DIR = Path(os.environ.get('APPDATA', Path.home())) / 'CoachD-Keygen'  # frühere Ablage
KEY_FILE = DATA_DIR / 'geheimer-schluessel.coachd-key'
DB_FILE = DATA_DIR / 'lizenzen.json'
DB_BACKUP = DATA_DIR / 'lizenzen-vor-dem-loeschen.json'  # Stand vor dem letzten Löschen
APP_LICENSE_JS = Path(__file__).resolve().parent.parent / 'web' / 'js' / 'license.js'
# Sperrliste: eigene Kopie hier, veröffentlicht auf GitHub (web/sperrliste.json → GitHub Pages), dort fragt CoachD sie ab
SPERRLISTE = DATA_DIR / 'sperrliste.json'
REPO_URL = 'https://github.com/bode171/CoachD.git'
LIST_URL = 'https://bode171.github.io/CoachD/sperrliste.json'


# ── Daten ────────────────────────────────────────────────────────────────

def migrate_legacy() -> None:
    """Schlüssel und Tabelle aus der früheren Ablage (%APPDATA%) übernehmen."""
    if KEY_FILE.exists() or not (LEGACY_DIR / KEY_FILE.name).exists():
        return
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    for name in (KEY_FILE.name, DB_FILE.name):
        src = LEGACY_DIR / name
        if src.exists():
            (DATA_DIR / name).write_bytes(src.read_bytes())


def load_secret() -> bytes | None:
    migrate_legacy()
    if not KEY_FILE.exists():
        return None
    for line in KEY_FILE.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if re.fullmatch(r'[0-9a-fA-F]{64}', line):
            return bytes.fromhex(line)
    raise ValueError(f'{KEY_FILE} enthält keinen gültigen Schlüssel.')


def save_secret(secret: bytes, path: Path = KEY_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('# CoachD-Keygen – geheimer Schlüssel. NIE weitergeben, NIE ins Repository.\n'
                    f'# Öffentlicher Schlüssel (steht in der App): {lizenz.public_key(secret).hex()}\n'
                    f'{secret.hex()}\n', encoding='utf-8')


def app_public_key() -> str | None:
    """Öffentlichen Schlüssel aus web/js/license.js lesen (falls der Keygen im Projekt liegt)."""
    try:
        m = re.search(r"PUBLIC_KEY\s*=\s*'([0-9a-f]{64})'", APP_LICENSE_JS.read_text(encoding='utf-8'))
        return m.group(1) if m else None
    except OSError:
        return None


def load_db() -> list[dict]:
    if not DB_FILE.exists():
        return []
    return json.loads(DB_FILE.read_text(encoding='utf-8'))


def save_db(rows: list[dict]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = DB_FILE.with_suffix('.tmp')
    tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(DB_FILE)


def one_year(today: dt.date) -> dt.date:
    try:
        return today.replace(year=today.year + 1)
    except ValueError:  # 29. Februar
        return today.replace(year=today.year + 1, day=28)


def make_license(secret: bytes, name: str, id_text: str, until: dt.date | None) -> dict:
    if not name.strip():
        raise ValueError('Bitte einen Namen eingeben.')
    raw, platform = lizenz.parse_id(id_text)
    today = dt.date.today()
    if until is not None and until < today:
        raise ValueError('Das Ablaufdatum liegt in der Vergangenheit.')
    code = lizenz.issue(secret, name, raw, platform, until, today)
    return {
        'name': name.strip(), 'platform': lizenz.PLATFORMS[platform], 'id': lizenz.format_id(raw),
        'code': code, 'issued': today.isoformat(), 'until': until.isoformat() if until else 'unbegrenzt',
    }


def revoked_ids(rows: list[dict]) -> list[str]:
    return sorted({lizenz.clean(r['id']) for r in rows if r.get('revoked')})


def write_revocations(secret: bytes, rows: list[dict]) -> Path:
    """Signierte Sperrliste neben den Schlüssel schreiben (noch nicht veröffentlicht)."""
    data = lizenz.revocation_list(secret, revoked_ids(rows))
    SPERRLISTE.write_text(json.dumps(data, indent=1) + '\n', encoding='utf-8')
    return SPERRLISTE


def list_is_live(rows: list[dict]) -> bool:
    """Steht genau das online, was in der Tabelle gesperrt ist? Wirft OSError ohne Internet."""
    with urllib.request.urlopen(f'{LIST_URL}?t={time.time()}', timeout=15) as res:
        online = json.loads(res.read())
    return sorted(online['ids']) == sorted(lizenz.revocation_hash(i) for i in revoked_ids(rows))


def publish_revocations() -> None:
    """Sperrliste auf GitHub hochladen – nur diese eine Datei, mit der GitHub-Anmeldung dieses PCs."""
    git = shutil.which('git') or r'C:\Program Files\Git\cmd\git.exe'
    env = {**os.environ, 'GIT_TERMINAL_PROMPT': '0'}

    def run(*args: str, cwd: str | None = None) -> str:
        res = subprocess.run([git, *args], cwd=cwd, env=env, capture_output=True, text=True, encoding='utf-8',
                             errors='replace', timeout=180, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if res.returncode:
            raise RuntimeError(res.stderr.strip()[-300:] or 'git ist fehlgeschlagen')
        return res.stdout

    for attempt in (1, 2):  # zweiter Versuch, falls gleichzeitig etwas anderes hochgeladen wurde
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            run('clone', '-q', '--depth', '1', '--branch', 'main', REPO_URL, tmp)
            shutil.copyfile(SPERRLISTE, Path(tmp) / 'web' / 'sperrliste.json')
            if not run('status', '--porcelain', cwd=tmp).strip():
                return
            run('-c', 'user.name=CoachD-Keygen', '-c', 'user.email=keygen@coachd.invalid',
                'commit', '-q', '-m', 'Sperrliste aktualisiert', '--', 'web/sperrliste.json', cwd=tmp)
            try:
                run('push', '-q', 'origin', 'HEAD:main', cwd=tmp)
                return
            except RuntimeError:
                if attempt == 2:
                    raise


def wait_until_live(rows: list[dict], minutes: int = 6) -> bool:
    end = time.time() + minutes * 60
    while time.time() < end:
        try:
            if list_is_live(rows):
                return True
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(10)
    return False


def set_revoked(rows: list[dict], id_text: str, revoked: bool) -> int:
    """Alle Lizenzen dieser ID sperren/entsperren. Liefert die Anzahl."""
    raw, _ = lizenz.parse_id(id_text)
    hits = [r for r in rows if lizenz.clean(r['id']) == raw]
    for r in hits:
        r['revoked'] = revoked
    return len(hits)


def visible(rows: list[dict]) -> list[dict]:
    return [r for r in rows if not r.get('deleted')]


def status(row: dict) -> str:
    if row.get('revoked'):
        return 'gesperrt'
    if row['until'] != 'unbegrenzt' and dt.date.fromisoformat(row['until']) < dt.date.today():
        return 'abgelaufen'
    return 'aktiv'


def delete_licenses(rows: list[dict], codes: set[str]) -> list[dict]:
    """Lizenzen aus der Tabelle nehmen. Gesperrte bleiben unsichtbar gespeichert:
    Aus ihnen entsteht die Sperrliste, sonst würde Löschen die Sperre aufheben."""
    kept = []
    for r in rows:
        if r['code'] not in codes:
            kept.append(r)
        elif r.get('revoked'):
            kept.append({**r, 'deleted': True})
    return kept


def export_csv(rows: list[dict], path: Path) -> None:
    with path.open('w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f, delimiter=';')
        w.writerow(['Name', 'Plattform', 'ID', 'Code', 'Ausgestellt', 'Gültig bis', 'Status'])
        for r in visible(rows):
            w.writerow([r['name'], r['platform'], r['id'], r['code'], r['issued'], r['until'],
                        status(r)])


# ── Kommandozeile ────────────────────────────────────────────────────────

def cli(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description='CoachD-Keygen')
    ap.add_argument('--init', action='store_true')
    ap.add_argument('--pubkey', action='store_true')
    ap.add_argument('--issue', nargs=2, metavar=('NAME', 'ID'))
    ap.add_argument('--until')
    ap.add_argument('--forever', action='store_true')
    ap.add_argument('--no-record', action='store_true')
    ap.add_argument('--revoke')
    ap.add_argument('--unrevoke')
    ap.add_argument('--write-list', action='store_true')
    a = ap.parse_args(argv)
    if a.init:
        if KEY_FILE.exists():
            print(f'Schlüssel gibt es schon: {KEY_FILE}')
        else:
            save_secret(lizenz.new_secret())
            print(f'Neuer Schlüssel angelegt: {KEY_FILE}')
    secret = load_secret()
    if a.pubkey:
        print(lizenz.public_key(secret).hex() if secret else 'Noch kein Schlüssel (--init).')
    if a.issue:
        if not secret:
            print('Noch kein Schlüssel (--init).')
            return 1
        until = None if a.forever else (dt.date.fromisoformat(a.until) if a.until else one_year(dt.date.today()))
        row = make_license(secret, a.issue[0], a.issue[1], until)
        if not a.no_record:
            save_db(load_db() + [row])
        print(row['code'])
    if a.revoke or a.unrevoke:
        rows = load_db()
        n = set_revoked(rows, a.revoke or a.unrevoke, bool(a.revoke))
        if not n:
            print('Keine Lizenz mit dieser ID in der Tabelle.')
            return 1
        save_db(rows)
        a.write_list = True
        print(f'{n} Lizenz(en) {"gesperrt" if a.revoke else "entsperrt"}.')
    if a.write_list and secret:
        path = write_revocations(secret, load_db())
        print(f'Sperrliste: {path}')
        publish_revocations()
        print('Aktiv.' if wait_until_live(load_db()) else 'Hochgeladen, aber noch nicht online.')
    return 0


# ── Fenster ──────────────────────────────────────────────────────────────

def gui() -> int:
    from PySide6.QtCore import QDate, QItemSelectionModel, QObject, Qt, Signal
    from PySide6.QtGui import QFont, QGuiApplication, QIcon, QKeySequence, QShortcut
    from PySide6.QtWidgets import (
        QAbstractItemView, QApplication, QButtonGroup, QDateEdit, QFileDialog, QFormLayout, QGroupBox,
        QHBoxLayout, QHeaderView, QLabel, QLineEdit, QMainWindow, QMessageBox, QPlainTextEdit,
        QPushButton, QRadioButton, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget,
    )

    app = QApplication(sys.argv)
    app.setApplicationName('CoachD-Keygen')
    app.setFont(QFont('Segoe UI', 10))
    here = Path(__file__).resolve().parent
    icon_file = next((p for p in (here.parent / 'web' / 'assets' / 'icons' / 'icon-192.png', here / 'icon-192.png') if p.is_file()), None)
    if icon_file:
        app.setWindowIcon(QIcon(str(icon_file)))

    secret = load_secret()
    if secret is None:
        box = QMessageBox(QMessageBox.Icon.Question, 'CoachD-Keygen',
                          'Es gibt noch keinen geheimen Schlüssel.\n\n'
                          'Hast du eine Sicherung (z. B. auf einem USB-Stick), lade sie. '
                          'Ein neuer Schlüssel passt nicht zu Codes und App-Versionen mit dem alten Schlüssel.')
        load_btn = box.addButton('Sicherung laden …', QMessageBox.ButtonRole.AcceptRole)
        new_btn = box.addButton('Neuen Schlüssel erzeugen', QMessageBox.ButtonRole.ActionRole)
        box.addButton('Abbrechen', QMessageBox.ButtonRole.RejectRole)
        box.exec()
        if box.clickedButton() is load_btn:
            path, _ = QFileDialog.getOpenFileName(None, 'Sicherung laden', '', 'CoachD-Schlüssel (*.coachd-key);;Alle Dateien (*)')
            if not path:
                return 0
            text = Path(path).read_text(encoding='utf-8')
            m = re.search(r'^[0-9a-fA-F]{64}$', text, re.M)
            if not m:
                QMessageBox.critical(None, 'CoachD-Keygen', 'In der Datei ist kein Schlüssel.')
                return 1
            secret = bytes.fromhex(m.group(0))
            save_secret(secret)
        elif box.clickedButton() is new_btn:
            secret = lizenz.new_secret()
            save_secret(secret)
        else:
            return 0

    pub = lizenz.public_key(secret).hex()
    expected = app_public_key()

    win = QMainWindow()
    win.setWindowTitle('CoachD-Keygen')
    win.resize(1000, 680)
    central = QWidget()
    root = QVBoxLayout(central)
    root.setContentsMargins(20, 16, 20, 16)
    root.setSpacing(12)

    title = QLabel('<span style="font-size:20px;font-weight:600">CoachD-Keygen</span>'
                   '&nbsp;&nbsp;<span style="color:#6E6E73">Freischaltcodes für Windows und iPad</span>')
    root.addWidget(title)
    if expected and expected != pub:
        warn = QLabel('⚠ Dieser Schlüssel passt nicht zur App im Projektordner – Codes werden dort abgelehnt.')
        warn.setStyleSheet('color:#D70015;font-weight:600')
        root.addWidget(warn)

    # Neue Lizenz
    group = QGroupBox('Neue Lizenz')
    form = QFormLayout(group)
    name = QLineEdit()
    name.setPlaceholderText('z. B. Max Mustermann')
    id_edit = QLineEdit()
    id_edit.setPlaceholderText('ID aus der App, z. B. 7F3K-92QM-XA41')
    id_info = QLabel(' ')
    id_box = QVBoxLayout()
    id_box.setSpacing(2)
    id_box.addWidget(id_edit)
    id_box.addWidget(id_info)
    form.addRow('Name', name)
    form.addRow('ID', id_box)

    r_year = QRadioButton('1 Jahr')
    r_date = QRadioButton('bis')
    r_forever = QRadioButton('unbegrenzt')
    r_year.setChecked(True)
    grp = QButtonGroup(group)
    for r in (r_year, r_date, r_forever):
        grp.addButton(r)
    date = QDateEdit(QDate.currentDate().addYears(1))
    date.setCalendarPopup(True)
    date.setDisplayFormat('dd.MM.yyyy')
    date.setEnabled(False)
    r_date.toggled.connect(date.setEnabled)
    run = QHBoxLayout()
    for wdg in (r_year, r_date, date, r_forever):
        run.addWidget(wdg)
    run.addStretch(1)
    form.addRow('Laufzeit', run)

    make_btn = QPushButton('Code erzeugen')
    make_btn.setDefault(True)
    form.addRow('', make_btn)

    code_view = QPlainTextEdit()
    code_view.setReadOnly(True)
    code_view.setFixedHeight(70)
    code_view.setFont(QFont('Consolas', 10))
    copy_btn = QPushButton('Kopieren')
    copy_btn.setEnabled(False)
    code_row = QHBoxLayout()
    code_row.addWidget(code_view, 1)
    code_row.addWidget(copy_btn)
    form.addRow('Code', code_row)
    root.addWidget(group)

    # Tabelle
    table = QTableWidget(0, 7)
    table.setHorizontalHeaderLabels(['Name', 'Plattform', 'ID', 'Code', 'Ausgestellt', 'Gültig bis', 'Status'])
    table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
    table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
    table.verticalHeader().setVisible(False)
    head = table.horizontalHeader()
    for col in range(7):
        head.setSectionResizeMode(col, QHeaderView.ResizeMode.ResizeToContents)
    head.setSectionResizeMode(3, QHeaderView.ResizeMode.Stretch)
    lbl = QLabel('Ausgestellte Lizenzen  <span style="color:#6E6E73">(Doppelklick kopiert den Code, mit Strg oder Umschalt mehrere auswählen)</span>')
    root.addWidget(lbl)
    root.addWidget(table, 1)

    def fill_table():
        rows = visible(load_db())
        table.setRowCount(len(rows))
        for i, r in enumerate(reversed(rows)):
            until = r['until'] if r['until'] == 'unbegrenzt' else dt.date.fromisoformat(r['until']).strftime('%d.%m.%Y')
            vals = [r['name'], r['platform'], r['id'], r['code'], dt.date.fromisoformat(r['issued']).strftime('%d.%m.%Y'), until,
                    status(r)]
            for c, v in enumerate(vals):
                item = QTableWidgetItem(v)
                if r.get('revoked'):
                    item.setForeground(Qt.GlobalColor.red)
                elif vals[6] == 'abgelaufen':
                    item.setForeground(Qt.GlobalColor.gray)
                table.setItem(i, c, item)

    # Stand der Sperren: Eine Sperre wirkt erst, wenn die Liste online ist
    lock_lbl = QLabel('Sperren werden geprüft …')
    lock_lbl.setWordWrap(True)
    publish_btn = QPushButton('Jetzt veröffentlichen')
    publish_btn.setVisible(False)
    lock_row = QHBoxLayout()
    lock_row.addWidget(lock_lbl, 1)
    lock_row.addWidget(publish_btn)
    root.addLayout(lock_row)

    class Bridge(QObject):
        state = Signal(int, str, str, bool)  # Auftrag, Text, Farbe, Knopf zeigen

    bridge = Bridge()
    job = [0]  # nur der jüngste Auftrag darf die Anzeige ändern

    def show_lock(number: int, text: str, color: str, button: bool):
        if number != job[0]:
            return
        lock_lbl.setText(text)
        lock_lbl.setStyleSheet(f'color:{color};font-weight:600')
        publish_btn.setVisible(button)

    bridge.state.connect(show_lock)
    publish_lock = threading.Lock()

    def lock_job(publish: bool):
        job[0] += 1
        number, rows = job[0], load_db()

        def tell(text: str, color: str, button: bool = False):
            try:
                bridge.state.emit(number, text, color, button)
            except RuntimeError:
                pass  # Fenster schon zu

        def work():
            try:
                if publish:
                    tell('Sperrliste wird veröffentlicht … Bitte den Keygen offen lassen.', '#B25000')
                    with publish_lock:
                        if number == job[0]:
                            publish_revocations()
                    tell('Hochgeladen. Es dauert etwa 1 bis 2 Minuten, bis sie online ist …', '#B25000')
                    live = wait_until_live(rows)
                else:
                    live = list_is_live(rows)
            except Exception as err:  # noqa: BLE001 – jede Ursache anzeigen
                if publish:
                    tell(f'⚠ Nicht veröffentlicht, die Änderung wirkt noch nicht: {err}', '#D70015', True)
                else:
                    tell('Sperren konnten nicht geprüft werden (kein Internet?).', '#6E6E73')
                return
            if live:
                tell('✓ Sperrliste ist online und aktuell.', '#1F8A70')
            else:
                tell('⚠ Die Sperren in der Tabelle sind noch nicht online und wirken noch nicht.', '#D70015', True)

        threading.Thread(target=work, daemon=True).start()

    def publish_now():
        write_revocations(secret, load_db())
        lock_job(True)

    publish_btn.clicked.connect(publish_now)

    # Knöpfe unten
    bottom = QHBoxLayout()
    csv_btn = QPushButton('Als CSV exportieren …')
    backup_btn = QPushButton('Schlüssel sichern …')
    revoke_btn = QPushButton('Sperren …')
    unrevoke_btn = QPushButton('Entsperren')
    bottom.addWidget(csv_btn)
    bottom.addWidget(revoke_btn)
    bottom.addWidget(unrevoke_btn)
    expired_btn = QPushButton('Abgelaufene auswählen')
    delete_btn = QPushButton('Löschen …')
    bottom.addWidget(expired_btn)
    bottom.addWidget(delete_btn)
    bottom.addStretch(1)
    key_lbl = QLabel(f'<span style="color:#6E6E73">Öffentlicher Schlüssel: {pub[:16]}…</span>')
    key_lbl.setToolTip(pub)
    bottom.addWidget(key_lbl)
    bottom.addWidget(backup_btn)
    root.addLayout(bottom)

    def check_id():
        text = id_edit.text().strip()
        if not text:
            id_info.setText(' ')
            return
        try:
            raw, platform = lizenz.parse_id(text)
            id_info.setText(f'<span style="color:#1F8A70">✓ {lizenz.PLATFORMS[platform]} – {lizenz.format_id(raw)}</span>')
        except ValueError as e:
            id_info.setText(f'<span style="color:#D70015">{e}</span>')

    def make():
        try:
            until = None if r_forever.isChecked() else (
                date.date().toPython() if r_date.isChecked() else one_year(dt.date.today()))
            row = make_license(secret, name.text(), id_edit.text(), until)
        except ValueError as e:
            QMessageBox.warning(win, 'CoachD-Keygen', str(e))
            return
        save_db(load_db() + [row])
        code_view.setPlainText(row['code'])
        copy_btn.setEnabled(True)
        QGuiApplication.clipboard().setText(row['code'])
        fill_table()
        win.statusBar().showMessage(f'Code für {row["name"]} erzeugt und in die Zwischenablage kopiert.', 6000)

    def copy_code():
        QGuiApplication.clipboard().setText(code_view.toPlainText())
        win.statusBar().showMessage('Code kopiert.', 3000)

    def copy_row(row, _col):
        QGuiApplication.clipboard().setText(table.item(row, 3).text())
        win.statusBar().showMessage(f'Code von {table.item(row, 0).text()} kopiert.', 3000)

    def do_csv():
        path, _ = QFileDialog.getSaveFileName(win, 'Als CSV exportieren', str(Path.home() / 'CoachD-Lizenzen.csv'), 'CSV (*.csv)')
        if path:
            export_csv(load_db(), Path(path))
            win.statusBar().showMessage(f'Gesichert: {path}', 5000)

    def do_backup():
        path, _ = QFileDialog.getSaveFileName(win, 'Schlüssel sichern (z. B. auf USB-Stick)',
                                              str(Path.home() / 'CoachD-Keygen-Sicherung.coachd-key'),
                                              'CoachD-Schlüssel (*.coachd-key)')
        if path:
            save_secret(secret, Path(path))
            QMessageBox.information(win, 'CoachD-Keygen', f'Schlüssel gesichert:\n{path}\n\nBewahre die Sicherung gut auf und gib sie niemandem.')

    def toggle_revoked(revoke: bool):
        row = table.currentRow()
        if row < 0:
            QMessageBox.information(win, 'CoachD-Keygen', 'Wähle zuerst eine Lizenz in der Tabelle aus.')
            return
        name_txt, id_txt = table.item(row, 0).text(), table.item(row, 2).text()
        if revoke:
            ok = QMessageBox.question(
                win, 'Lizenz sperren',
                f'Lizenz von {name_txt} ({id_txt}) sperren?\n\n'
                'Alle Codes für diese ID werden ungültig, sobald CoachD auf dem Gerät das nächste Mal '
                'mit Internet startet. Danach läuft CoachD dort nur noch zum Lesen.\n\n'
                'Die Sperre wird jetzt automatisch veröffentlicht.')
            if ok != QMessageBox.StandardButton.Yes:
                return
        rows = load_db()
        set_revoked(rows, id_txt, revoke)
        save_db(rows)
        fill_table()
        publish_now()
        win.statusBar().showMessage(f'{name_txt} {"gesperrt" if revoke else "entsperrt"}.', 10000)

    def select_expired():
        table.clearSelection()
        mode = QItemSelectionModel.SelectionFlag.Select | QItemSelectionModel.SelectionFlag.Rows
        hits = [i for i in range(table.rowCount()) if table.item(i, 6).text() == 'abgelaufen']
        for i in hits:
            table.selectionModel().select(table.model().index(i, 0), mode)
        win.statusBar().showMessage(f'{len(hits)} abgelaufene Lizenz(en) ausgewählt.' if hits else 'Keine abgelaufenen Lizenzen.', 5000)

    def delete_selected():
        picked = sorted({i.row() for i in table.selectionModel().selectedRows()})
        if not picked:
            QMessageBox.information(win, 'CoachD-Keygen', 'Wähle zuerst eine oder mehrere Lizenzen in der Tabelle aus.')
            return
        cells = [[table.item(i, c).text() for c in range(7)] for i in picked]
        lines = [f'•  {c[0]} ({c[2]}) – {c[6]}, bis {c[5]}' for c in cells[:10]]
        if len(cells) > 10:
            lines.append(f'… und {len(cells) - 10} weitere')
        text = ('Diese Lizenz' if len(cells) == 1 else f'Diese {len(cells)} Lizenzen') + ' aus der Liste löschen?\n\n' + '\n'.join(lines)
        if any(c[6] == 'aktiv' for c in cells):
            text += ('\n\n⚠ Aktive Codes funktionieren auf dem Gerät weiter, du kannst sie hier aber nicht mehr '
                     'nachsehen, erneut schicken oder sperren. Zum Abschalten nimm „Sperren …“.')
        if any(c[6] == 'gesperrt' for c in cells):
            text += '\n\nGesperrte Codes bleiben gesperrt.'
        yes, no = QMessageBox.StandardButton.Yes, QMessageBox.StandardButton.No
        if QMessageBox.question(win, 'Lizenz löschen', text, yes | no, no) != yes:
            return
        DB_BACKUP.write_bytes(DB_FILE.read_bytes())
        save_db(delete_licenses(load_db(), {c[3] for c in cells}))
        fill_table()
        table.clearSelection()
        win.statusBar().showMessage(f'{len(cells)} Lizenz(en) gelöscht.', 6000)

    expired_btn.clicked.connect(select_expired)
    delete_btn.clicked.connect(delete_selected)
    QShortcut(QKeySequence(QKeySequence.StandardKey.Delete), table, delete_selected, context=Qt.ShortcutContext.WidgetShortcut)
    revoke_btn.clicked.connect(lambda: toggle_revoked(True))
    unrevoke_btn.clicked.connect(lambda: toggle_revoked(False))
    id_edit.textChanged.connect(check_id)
    make_btn.clicked.connect(make)
    copy_btn.clicked.connect(copy_code)
    table.cellDoubleClicked.connect(copy_row)
    csv_btn.clicked.connect(do_csv)
    backup_btn.clicked.connect(do_backup)
    fill_table()

    win.setCentralWidget(central)
    win.statusBar().showMessage(f'Daten: {DATA_DIR}')
    win.show()
    lock_job(False)
    return app.exec()


if __name__ == '__main__':
    sys.exit(cli(sys.argv[1:]) if len(sys.argv) > 1 else gui())

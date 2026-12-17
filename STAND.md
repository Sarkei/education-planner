# Stand Education Planner — 17.12.2026 (3.4.4)

## Läuft

- Ordnerbaum mit Drag & Drop, Papierkorb, Upload in 8-MB-Teilen, Rechtsklick-Menü.
- Sync-Ordner des NAS (seit 3.4.2 bildet er „Dateien" allein ab: Baum und
  Wurzelliste zeigen 1:1 den Inhalt von `/home/nasadmin/Sync`, die eigene Ablage
  steht dort nicht mehr; vorher Zweig bzw. Seite `#/sync`): Originale ansehen,
  bearbeiten, hochladen, verschieben, löschen und als Textdatei anlegen — nur für
  das Konto aus `NAS_USER`.
- Datei-Reiter und Splitscreen (zwei Dokumente nebeneinander ab 1024 px).
- Rechtsklick-Menü je Knotentyp: eigener Knoten alles, Nur-Lese-Knoten nur
  Ansehen/Kopieren/Herunterladen, NAS-Ordner samt Anlegen und Hochladen.
- Office-Editor für docx/xlsx/pptx/odt/ods/odp über ONLYOFFICE, Co-Editing mehrerer Nutzer.
- Automatisches Speichern mit Versionen (letzte 20 bleiben).
- Freigaben pro Ordner/Datei (ansehen/bearbeiten, vererbt auf alles darunter), Ansicht
  „Mit mir geteilt".
- Kalender: Termine, Prüfungen, Berichtshefte; WebUntis live (Stundenplan + Prüfungen).
- iCal-Abo je Nutzer unter `/ical/<token>`, Token erneuerbar.
- Noten: Schuljahre (Noten 1–6 oder Punkte 0–15), Fächer mit mehreren Lehrkräften,
  Prüfungstypen je Schuljahr und Auswahl je Fach, gewichtete Einzelnoten, Schnitt.
- Sammelablage als fester Ordner je Nutzer (`nodes.special = 'inbox'`) mit eigener Ansicht.
- Chat: direkt und Gruppe, Ungelesen-Zähler, Dateiversand mit automatischem Leserecht.
- Volltextsuche über Word, Excel, PowerPoint, PDF und Text (`tsvector`, deutsche Wortstämme).
- Vorschau für PDF, Bilder, Audio, Video, Code; PDF mit Zeichnen (Desktop).
- PDF-Anmerkungen mehrerer Nutzer laufen in Echtzeit zusammen (Stand-Abfrage alle
  2,5 s, Zusammenführen je Seite, 409 statt Überschreiben).
- Handy: Office und PDF nur lesend, Text und Markdown editierbar.

## Zuletzt geändert

- 17.12.2026 — 3.4.4: Ziehen in einen Ordner bleibt im Ordner (zwei Aufrufe
  vorher), geteilte Dateien mit Bearbeiten-Recht öffnen bearbeitbar, Upload in
  den Sync-Ordner über http, Meldungen mit richtigem Host und Route,
  Rechtsklick-Menü je Knotentyp, Splitscreen ab 1024 px, PDF-Anmerkungen in
  Echtzeit.
- 16.12.2026 — 3.4.3: Der Dateibaum am Handy öffnet im Vollbild; vorher 19 rem
  breit, wodurch ab der dritten Ebene keine Namen mehr lesbar waren.
- 16.12.2026 — 3.4.2: „Dateien" zeigt nur noch den Sync-Ordner (keine
  Ablage-Altlasten im Baum), „Neue Datei" legt Textdateien im Sync an
  (`POST /api/nas/datei`), alte Ordnerauswahl wird verworfen.
- 16.12.2026 — 3.4.1: Sync-Inhalt direkt in der obersten Ebene von „Dateien"
  statt unter einem Knoten „Sync-Ordner"; Ordner anlegen und Löschen aus dem Baum
  im Sync, doppelte Einträge beim Nachladen behoben.
- 16.12.2026 — 3.4.0: Sync-Ordner im Dateibaum statt eigener Seite; Bearbeiten-Dialog
  im Schuljahr (Fächer, mehrere Lehrkräfte je Fach, Prüfungstypen samt Auswahl je Fach).
- 16.12.2026 — 3.3.0: Sync-Ordner des NAS im Planner, Schreiben in die Originale,
  Zugriff auf ein Konto begrenzt.
- 13.12.2026 — 2.0.0: Kalender mit iCal und WebUntis, Noten, Sammelablage, Chat,
  Reiter und Splitscreen, Lesemodus am Handy.

## Bekannte Grenzen

- WebUntis wird je Nutzer in `#/einstellungen` verbunden (Schule suchen, Benutzer,
  Passwort); ohne Zugang bleibt der Stundenplan leer.
- `.drawio` läuft über den öffentlichen draw.io-Editor (`DRAWIO_URL`), für einen
  eigenen Container genügt die Variable.
- Chat fragt weiter alle fünf Sekunden; Zustellung per Push/SSE ist nicht gebaut.

## Deploy

| Was | Wert |
|---|---|
| Container | `education-planner` (+ `education-planner-db`, `education-onlyoffice`) |
| Domain | `education-planner.nas-timgreen.com` |
| Datenbank | PostgreSQL im Container `education-planner-db` |
| Build | `npm run build && npm run build:server` (im Node-Container) |
| Deploy | `scripts/deploy.sh` — kopiert `dist/` und `server.js` nach `/volume3/education_planner/app` |
| Neustart | nur bei Änderungen an `server.js` nötig (`docker restart education-planner`), damit `initDb` die Tabellen anlegt |
| Rollback | `stand-<datum>.tgz` im App-Verzeichnis, das `deploy.sh` vorher ablegt |

## Fallstricke

- **Der 8-MB-Upload in Teilen ist Pflicht** — Cloudflare bricht Requests über 100 MB ab.
- **ONLYOFFICE meldet Änderungen per Callback**, der Server schreibt atomar und legt eine
  Version an.
- **Die Rechte im Office-Editor stecken im signierten Token.** Nachträgliche Änderungen am
  Config-Objekt im Browser brechen die Signatur („keine Rechte"). Lesemodus deshalb über
  `POST /api/nodes/:id/config {nurLesen:true}`.
- **Neue Tabellen nur über `initDb`** — jede Änderung als `create table if not exists` bzw.
  `add column if not exists`, sonst fehlt sie nach dem nächsten Neustart.
- **Async-Handler brauchen den Wrapper aus `server/async-router.ts`.** Express 4 fängt
  abgelehnte Promises nicht; ohne Wrapper hängt die Anfrage und Cloudflare antwortet 524.
- **Routen mit festen Namen vor `/:id` registrieren** — sonst schluckt `/:id` z. B. `feed`
  und Postgres wirft einen UUID-Fehler.
- **Versionsnummer und Versionstabelle hängen zusammen** — beim Aufräumen alter Versionen
  nie beide trennen.

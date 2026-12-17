# Education Planner

**Unterlagen für die Berufsschule, sortiert wie ein Notizbuch.** Links der Ordnerbaum, rechts das
Dokument im Office-Editor — alles liegt als echte Datei auf dem NAS, Änderungen werden automatisch
gespeichert. Kein Cloud-Abo, keine Datei, die nur in einer App existiert.

![Dateien am Desktop](docs/bilder/dateien-desktop-hell.png)

## Was es löst

Berufsschule heißt: Arbeitsblätter, Präsentationen, Skripte, Hausaufgaben — verteilt auf Downloads,
Mails und USB-Sticks. Dieses Werkzeug gibt ihnen einen Ort mit Baum, Suche und Papierkorb, öffnet
Word-, Excel- und PowerPoint-Dateien direkt im Browser und hält Versionen fest.

| Am Handy | Noten |
| --- | --- |
| ![Dateien am Handy](docs/bilder/dateien-mobil-dunkel.png) | ![Noten](docs/bilder/noten-desktop-hell.png) |

![Kalender im dunklen Design](docs/bilder/kalender-desktop-dunkel.png)

## Funktionen

- **Ordnerbaum** mit beliebig tiefer Struktur; Dateien und Ordner anlegen, umbenennen, verschieben
  (Drag & Drop im Baum und in der Dateiliste), in den Papierkorb legen und wiederherstellen.
- **Upload** vom Rechner per Knopfdruck oder Drag & Drop, in 8-MB-Teilen — dadurch gehen auch große
  Dateien durch den Cloudflare-Tunnel (100-MB-Grenze pro Request).
- **Office-Editor**: `.docx/.doc/.odt/.rtf/.txt`, `.xlsx/.xls/.ods/.csv`, `.pptx/.ppt/.odp` öffnen in
  ONLYOFFICE Docs. Neue Dateien lassen sich anlegen: Word, Excel, **Präsentation**, ODT, ODS, ODP,
  Notiz, Text, CSV, HTML — die Office-Formate mit gültiger Vorlage, damit der Editor sie direkt öffnet.
- **PDF-Bearbeitung in der App**: pdf.js zeichnet die Seite auf eine Leinwand; darüber liegen Stift,
  Marker, Text (9/12/16/22 pt), Radierer, Rückgängig/Wiederholen und „Seite leeren". Die Anmerkungen
  liegen als eigene Ebene beim Server (Tabelle `pdf_anmerkungen`), nicht im Dokument — dadurch
  bleiben sie änderbar, und ein zweiter Nutzer sieht sie ohne Neuladen (alle 2,5 s, Zusammenführen
  je Seite). Auf Wunsch gibt es eine Kopie mit eingebrannten Anmerkungen.
- **draw.io** für `.drawio`/`.dio`: Zeichnungseditor als iframe (`DRAWIO_URL`), gesichert über
  denselben Textweg wie `.md`.
- **PDF im eigenen Fenster**: ein PDF belegt die Hauptansicht nicht mehr — es öffnet ein Fenster
  über der Ordnerliste (am Handy bildschirmfüllend, am Rechner schwebend). Baum und Dateiliste
  bleiben bedienbar; ein Ordnerklick schließt das Fenster und zeigt den Ordnerinhalt.
- **Ansicht je Konto gespeichert**: aufgeklappte Ordner, gewählter Ordner und offene Dokumente
  liegen in der Datenbank (`ansicht_zustand`, `GET/PUT /api/zustand`). Dadurch zeigt jedes Gerät
  mit demselben Konto dieselbe Ansicht — am Laptop anfangen, am Handy weiterlesen.
- **Reiter und Splitscreen**: geöffnete Dokumente als Reiter über Liste und Editor, ab 1024 px
  zwei Seiten nebeneinander (nur für bearbeitbare Dokumente, PDFs liegen im Fenster).
- **Vorschau ohne Office**: PDF, Bilder (png/jpg/gif/webp/svg/bmp/tiff/avif),
  Audio (mp3/wav/ogg/m4a/flac/aac), Video (mp4/webm/mov/m4v/mkv); Text- und Code-Dateien (txt, md,
  csv, json, xml, html, css, js, ts, yml, ini, sh, sql, tex, log …) im Editor mit Strg+S.
- **Automatisches Speichern**: der Dokumentenserver meldet jede Änderung per Callback; der Server
  schreibt atomar, legt eine Version an (die letzten 20 bleiben) und erhöht die Versionsnummer. Ein
  Timer erzwingt alle 60 Sekunden ein Zwischenspeichern, damit ein Browser-Absturz nichts kostet.
- **Gemeinsames Arbeiten**: mehrere Nutzer im selben Dokument sehen sich live (Co-Editing von
  ONLYOFFICE), Freigaben pro Ordner oder Datei mit „ansehen" oder „bearbeiten", vererbt auf alles
  darunter.
- **Volltextsuche** über Dateinamen und Inhalte von Word (docx), Excel (xlsx), PowerPoint (pptx),
  OpenDocument, PDF und Textdateien. Der Text wird beim Hochladen und nach jedem Speichern im Editor
  extrahiert und als `tsvector` (deutsche Wortstämme) indiziert; Treffer erscheinen mit Textausschnitt.
- **Download** einzeln oder als ZIP für ganze Ordner.
- **Kalender** mit Monatsraster und Wochenplan, WebUntis-Stundenplan und Prüfungen je Nutzer,
  iCal-Abo (`/ical/<token>`) für Google Kalender, Berichtsheft mit Wochenliste und Druckblatt.
- **Noten** je Schuljahr (Noten 1–6 oder Punkte 0–15), Fächer mit mehreren Lehrkräften,
  Prüfungstypen mit Gewichtung, Schnitt je Fach und Jahr.
- **Sammelablage** für noch nicht einsortierte Dateien, per „Einpflegen" in den Baum übernehmbar.
- **Chat** (direkt und Gruppe) und ein KI-Assistent rechts, der Baum, Sammelablage und das offene
  Dokument liest und in Text, Tabellen und PDF schreibt.
- **Sync-Ordner des NAS** (`/data/sync`, nur für das Konto aus `NAS_USER`): ansehen, bearbeiten,
  hochladen, verschieben — die Dateien sind das Original, kein Abgleich in die App-Ablage.
- Nutzerverwaltung (erster Account wird Administrator), Passwort ändern, Passwort-Reset-Link.

## Technik

Vite + React 19 + Tailwind 4 im Frontend, ein Express-Server, PostgreSQL, ONLYOFFICE Docs
(Community Edition) als separater Container. Die Dateien liegen unter `/data/files` im Container,
im Compose gemountet auf `/volume3/education_planner/files`.

## Endpunkte (Auszug)

- `POST /api/auth/register|login`, `GET /api/auth/me`, `POST /api/auth/password`, `POST /api/auth/forgot|reset`
- `GET /api/auth/users`, `POST /api/auth/users`, `DELETE /api/auth/users/:id` (Administrator)
- `GET /api/nodes/tree`, `POST /api/nodes/folder`, `PATCH /api/nodes/:id`, `DELETE /api/nodes/:id`
- `GET /api/nodes/trash/list`, `POST /api/nodes/:id/restore`, `DELETE /api/nodes/:id/purge`
- `GET /api/nodes/:id/download` (Datei oder ZIP), `GET /api/nodes/:id/versions`
- `POST /api/uploads/init`, `PUT /api/uploads/:id/:index`, `POST /api/uploads/:id/complete`, `PUT /api/uploads/text/:id`
- `GET|POST /api/shares/:id`, `DELETE /api/shares/:id/:userId`, `GET /api/shares` (mit mir geteilt)
- `POST /api/nodes/:id/config` (Editor-Konfiguration), `GET /api/office/file/:id` (für den Dokumentenserver),
  `POST /api/office/callback/:id` (Speichern), `POST /api/office/:id/forcesave`

## Umgebung

| Variable | Bedeutung |
|---|---|
| `POSTGRES_*` | Datenbankverbindung |
| `JWT_SECRET` | Signatur der Anmelde-Token |
| `ONLYOFFICE_URL` | öffentliche Adresse des Dokumentenservers |
| `ONLYOFFICE_JWT_SECRET` | gemeinsames Secret für Editor-Konfiguration und Callback |
| `FILES_ROOT` / `VERSIONS_ROOT` / `TRASH_ROOT` / `TMP_ROOT` | Speicherpfade im Container |
| `INTERNAL_BASE_URL` | Adresse, unter der der Dokumentenserver die Datei abholt |
| `PUBLIC_BASE_URL` | Adresse, unter der der Dokumentenserver den Callback erreicht |
| `ALLOW_DEV_RESET_LINK` | `1` gibt den Reset-Link direkt in der Antwort zurück (ohne SMTP) |

## Deploy auf den eigenen Server

Diese App läuft als Container, aber **Frontend und Server werden als Dateien eingebunden**:
`/volume3/education_planner/app/dist`, `server.js` und `node_modules`. Ein Image-Build allein
ändert nichts — genau das ist die Falle. `scripts/deploy.sh` baut deshalb und kopiert `dist/` und
`server.js` an ihren Platz, mit Sicherung des Vorstands:

```bash
./scripts/deploy.sh
```

### Bilder neu erzeugen

`scripts/shot-config.json` beschreibt Ansichten und Themes (Demo-Zugang `GET /api/auth/demo`);
das Skript liegt im Agenten-Stack (`tools/shots.cjs`, Playwright-Container).

## Start

```bash
cp .env.example .env   # Werte eintragen
docker compose up -d --build
```

App: `http://<nas>:22238` · Dokumentenserver: `http://<nas>:22239`

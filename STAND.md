# Stand Education Planner — 03.12.2026

## Läuft

- Ordnerbaum mit Drag & Drop, Papierkorb, Upload in 8-MB-Teilen.
- Office-Editor für docx/xlsx/pptx/odt/ods/odp über ONLYOFFICE.
- Automatisches Speichern mit Versionen (letzte 20 bleiben).
- Co-Editing und Freigaben pro Ordner/Datei (ansehen/bearbeiten, vererbt).
- Volltextsuche über Word, Excel, PowerPoint, PDF und Text (`tsvector`, deutsche Wortstämme).
- Vorschau für PDF, Bilder, Audio, Video und Code.

## Zuletzt geändert

- 03.12.2026 — Kontrastkorrektur und Doku auf den neuen Standard umgestellt

## Bekannte Fehler

- Keine bekannt (Stand 03.12.2026).

## Nächste Schritte

- [ ] Kollaboratives Notizen-Widget für schnelle Mitschriften
- [ ] Zeitgesteuerte Freigaben (nur bis Datum)
- [ ] Suche mit Filtern nach Dateityp und Zeitraum

## Deploy

| Was | Wert |
|---|---|
| Container | `education-planner` |
| Domain | `education-planner.nas-timgreen.com` |
| Datenbank | PostgreSQL im Container `education-planner-db` |
| Build | `npm run build` (Vite) + Server-Build |
| Deploy | `docker cp dist/. education-planner:/app/dist/` + Restart |
| Rollback | vorheriger Container-Build |

## Fallstricke

- **Der 8-MB-Upload in Teilen ist Pflicht** — Cloudflare bricht Requests über 100 MB ab.
- **ONLYOFFICE meldet Änderungen per Callback**, der Server schreibt atomar und legt eine Version an.
- **Versionsnummer und Versionstabelle hängen zusammen** — beim Aufräumen alter Versionen nie beide trennen.

# Mitmachen — Education Planner

## Einrichten

```bash
git clone https://github.com/Sarkei/education-planner.git
cd education-planner
```

`npm run build` (Vite) + Server-Build

Werte aus `.env` (Vorlage: `.env.example`). Die `.env` wird nie committet.

## Arbeiten

- **Ein Commit pro Gedanke.** Nachricht: was und warum, nicht „fix".
- **Vor dem Push:** Build muss grün sein.
- **Farben nie direkt im Code** — alles über die Tokens aus `design/`, erzeugt aus
  `knowledge/design-system/kit/paletten.json`.
- **Datenbankänderung?** Immer als Migration, nie von Hand.
- **Neue Abhängigkeit?** Erst prüfen, ob es ohne geht.

## Deploy

`docker cp dist/. education-planner:/app/dist/` + Restart

Rollback: vorheriger Container-Build

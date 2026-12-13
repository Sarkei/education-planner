# Änderungen Education Planner

Alle nennenswerten Änderungen an diesem Projekt. Format nach
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach
[SemVer](https://semver.org/lang/de/).

## [Unreleased]

## [1.0.7] — 13.12.2026

### Geändert
- Untere Leiste am Handy auf die schwebende Pille umgestellt (12 px Randabstand,
  Glasfläche, 1-px-Kante, weicher Schatten, aktiver Bereich als weiche Fläche über die
  ganze Zelle) — dasselbe Bild wie in Fitness, Meal und Eishockey. Der Inhalt bekommt
  entsprechend mehr Fußraum, die Fußzeile endet weiter über der Leiste.

### Hinzugefügt
- **Windows-App:** Installer und Portable-EXE werden jetzt bei jedem Tag gebaut und ans
  Release gehängt (`Education-…`). Vorher gab es nur die APK.

## [1.0.5] — 13.12.2026

### Behoben
- Der APK-Bau signiert jetzt mit dem gemeinsamen Release-Schlüssel (Secret fehlte im Repo);
  dadurch sind Updates über die alte Installation möglich.
- Die Version im APK stand auf 1.0.0, weil die CI den Versionsnamen im Kommentar der
  Gradle-Datei ersetzte statt in der Zuweisung. Behoben und mit Prüfung abgesichert.

## [1.0.4] — 13.12.2026

### Behoben
- APK-Bau in der CI auf Gradle umgestellt (wie ScoreTab): das Android-Projekt in `twa/` ist
  eingecheckt, die CI baut nur noch und signiert mit dem gemeinsamen Release-Schlüssel.
  `bubblewrap` fragte im Lauf interaktiv nach dem Projekt und brach ab — deshalb blieben die
  Releases seit 1.0.3 stehen und die Download-Seite lieferte die alte Fassung.
- Die App prüft jetzt selbst auf GitHub nach einer neueren Fassung (`education://update`)
  und meldet sie.

## [1.0.3] — 12.12.2026

### Geändert
- Neues App-Symbol: ein aufgeschlagenes Buch mit Zeilen, gezeichnet aus einer Quelle
  (`scripts/icons-bauen.py`) für Favicon, PWA und Apple.
- Echte `maskable`-Symbole statt der quadratischen `any`-Datei; Manifest-Farben sind
  jetzt der App-Hintergrund (`#0e1116`).


### Geändert
- Dokumentation auf den gemeinsamen Standard umgestellt (STAND.md, CHANGELOG.md,
  CONTRIBUTING.md).

## [0.1.0] — 03.12.2026

### Hinzugefügt
- Stand dokumentiert: was läuft, bekannte Fehler, nächste Schritte, Deploy-Weg.

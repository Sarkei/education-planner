# Änderungen Education Planner

Alle nennenswerten Änderungen an diesem Projekt. Format nach
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach
[SemVer](https://semver.org/lang/de/).

## [Unreleased]

## [3.6.0] — 21.12.2026

### Sicherheit (P1)
- **Alle Fallback-Geheimnisse entfernt.** Sechs Stellen (JWT_SECRET in guards, nodes zweifach, search; POSTGRES_PASSWORD in db; ONLYOFFICE_JWT_SECRET in onlyoffice) ersetzt durch harten Abbruch über die neue Hilfsfunktion requireEnv: Fehlt eine Pflicht-Variable, startet der Server bewusst nicht mehr mit einem erratbaren Standardwert.

### Behoben
- **Widersprüchliche Theme-Standardwerte.** Der unbenutzte Scaffold useTheme in src/design/AppShell.tsx startete dunkel und nutzte einen anderen Speicherschlüssel als die App; beide sind auf den verbindlichen Standard hell (Schlüssel eduplanner.theme) gebracht.

## [3.5.4] — 17.12.2026

### Behoben
- **Grauer Rahmen um den Text beim Schreiben.** Das Eingabefeld trug einen
  gestrichelten Umriss, und jede gespeicherte Textstelle bekam dauerhaft einen
  Kasten in Textfarbe (40 % Deckkraft) — über einem gescannten Blatt sah das
  aus wie eine Fremdfläche. Beides ist weg: beim Schreiben steht nur Text und
  Cursor auf dem Blatt, der Umriss erscheint nur noch an der Stelle, über der
  der Zeiger liegt (und beim Radieren gestrichelt).
- **Textstellen ließen sich mit dem Text-Werkzeug nicht verschieben oder in der
  Breite ziehen.** Dort öffnete jeder Klick nur den Editor; verschiebbar waren
  Textstellen ausschließlich mit dem Auswahl-Werkzeug, was niemand ahnt. Jetzt
  gilt für beide Werkzeuge dasselbe: Ziehen verschiebt, Ziehen an der rechten
  Kante ändert die Breite (der Text bricht neu um), ein Tipp ohne Weg öffnet den
  Text zum Ändern. Der Zeiger zeigt es an (`move` bzw. `ew-resize`).

## [3.5.3] — 17.12.2026

### Behoben
- **PDFs im Sync-Ordner ließen sich nicht mehr bearbeiten.** Seit 3.5.2 öffnete
  jede Sync-Datei über `SyncDatei`, das den Betrachter ohne Kennung und ohne
  Werkzeugleiste einband; da die Dateien-Seite seit 3.4.2 nur den Sync-Ordner
  zeigt, war damit jedes PDF reine Ansicht. Jetzt hängt die Anmerkungsebene auch
  für Sync-Dateien am Server — am Pfad statt an einer Knoten-Kennung
  (`pdf_anmerkungen_nas`, `GET/PUT /api/nas/annotate`, `…/annotate/stand`,
  `…/annotate/pdf`, neues Modul `server/annotate-nas.ts`). Text, Stift und
  Marker sichern von selbst, bleiben nach dem Neuladen bearbeitbar, und die
  Originaldatei bleibt Byte für Byte unverändert — wichtig, weil Syncthing jede
  Änderung sofort auf alle Geräte verteilt.
- Verschieben und Umbenennen im Sync nimmt die Anmerkungen mit, Löschen räumt
  sie ab.
- Das gemeinsame Einbrennen der Anmerkungen in eine Kopie liegt jetzt einmal in
  `brenneEin` (`server/annotate.ts`) und wird von Ablage und Sync genutzt; die
  Route der Ablage ist dabei unverändert.

## [3.5.2] — 17.12.2026

### Behoben
- **Dateien aus dem Sync-Ordner öffneten weiter in einem Fenster.** Der Betrachter
  in `SyncBereich` war ein `Modal` mit `<iframe>` für PDFs — deshalb kam jedes
  Dokument dort als Popup. Jetzt öffnet jede Sync-Datei einen Reiter im
  Hauptbereich wie eine Datei der Ablage: PDF auf Leinwand (pdf.js), Bild, Ton
  und Video als Vorschau, Text im Editor mit automatischem Sichern, alles andere
  mit Herunterladen-Hinweis. Neu: `src/components/SyncDatei.tsx`; der Dialog in
  `SyncBereich` ist entfernt.
- Sync-Dateien bleiben aus dem Hash (`#/datei/...`) heraus: ihre Kennung trägt
  den Pfad mit Schrägstrichen, den die Route abgeschnitten hätte.
- Der Blob-Link einer Vorschau wird erst freigegeben, wenn er ersetzt wird oder
  die Ansicht verschwindet — vorher riss der Abruf von pdf.js mitten im Laden ab
  (`net::ERR_FILE_NOT_FOUND`).

## [3.5.1] — 17.12.2026

### Geändert
- **PDFs öffnen im Hauptbereich, nicht mehr im schwebenden Fenster.** Jedes
  Dokument belegt jetzt seinen Reiter in der Hauptspalte, genau wie in VS Code:
  Öffnen aus Baum oder Liste, Wechsel per Reiterklick, Schließen per Kreuz.
  Der Splitscreen nimmt jeden Dateityp, also auch ein PDF neben einem Word-Dokument.
  `DokumentFenster.tsx` samt `.fenster`-Regeln ist entfernt; die Regel „PDF
  umgeht Reiter und Splitscreen\" gibt es nicht mehr (`src/pages/FilesPage.tsx`).

## [3.4.4] — 17.12.2026

### Behoben
- **Ziehen in einen Ordner landete wieder oben.** Das Ablegen auf einer Baumzeile
  löste zwei Aufrufe aus: erst „in diesen Ordner", dann noch „in die oberste
  Ebene" (das Ereignis lief bis zur Wurzel durch). Im Netzwerk standen zwei
  `PATCH /api/nodes/<id>` hintereinander. Jetzt bleibt nur das Ziel unter dem
  Zeiger stehen (`stopPropagation` in `src/components/Tree.tsx`).
- **Geteilte Dateien mit Bearbeiten-Recht öffneten nur lesend.** `nodeAccess`
  gab das ermittelte Recht nicht an den Knoten weiter, `toDto` las deshalb bei
  jeder Einzelabfrage „view" — der Editor zeigte Geteiltes immer als „nur
  ansehen". Jetzt trägt der Knoten sein Recht (`server/guards.ts`).
- **Hochladen in den Sync-Ordner scheiterte über http.** `crypto.randomUUID()`
  gibt es nur in sicheren Kontexten; über die LAN-Adresse blieb die Datei mit
  „crypto.randomUUID is not a function" aus. Ausweichweg in `src/lib/nas.ts`
  (`auftragsKennung`).
- **Meldungen führten ins Leere.** Papierkorb-Erinnerung und Freigabe-Meldung
  trugen den Host `education.nas-timgreen.com` (gibt es nicht); die
  Freigabe-Meldung außerdem die falsche Route `#/file/<id>`. Beides läuft jetzt
  über `PUBLIC_BASE_URL` und `#/datei/<id>`.

### Geändert
- **Rechtsklick-Menü je Knotentyp vollständig und ehrlich.** Knoten mit nur
  Leserecht bieten nur noch Ansehen, Kopieren und Herunterladen (mit Hinweis
  „Nur Leserecht"); „Teilen" erscheint nur beim Eigentümer. Ein NAS-Ordner hat
  jetzt auch Neuer Ordner, Neue Datei, Datei hochladen und Ordner hochladen.
- **Splitscreen erst ab 1024 px.** Bisher standen zwei Dokumente ab 768 px
  nebeneinander (je etwa 360 px breit). Der Knopf erscheint ebenfalls erst dort;
  `hidden` aus Tailwind hatte gegen `.btn` verloren, deshalb die neue Regel
  `.nur-desktop-flex` in `src/design/ui.css`.
- **PDF-Anmerkungen in Echtzeit.** Ein zweiter Nutzer sieht die Beiträge des
  ersten ohne Neuladen: `GET /api/nodes/:id/annotate/stand` (wenige Zahlen, alle
  2,5 s), Zusammenführen je Seite statt Überschreiben, und `PUT` mit `stand`
  lehnt mit 409 ab, wenn inzwischen jemand anderes gesichert hat. Damit geht
  auch bei gleichzeitigem Zeichnen nichts verloren.

## [3.4.3] — 16.12.2026

### Geändert
- **Der Dateibaum am Handy öffnet im Vollbild.** Bisher war der Ausklapper 19 rem
  breit (maximal 85 % der Breite); bei 10 px Einzug je Ebene waren ab der dritten
  Ebene Ordnernamen abgeschnitten. Jetzt füllt er den Bildschirm samt sicherer
  Ränder, oben eine feste Zeile mit Titel und Schließen-Knopf, darunter die
  Knopfleiste und der scrollende Baum. Ein Tipp auf einen Ordner oder eine Datei
  schließt ihn wie bisher.

## [3.4.2] — 16.12.2026

### Geändert
- **„Dateien" zeigt nur noch den Sync-Ordner.** Eigene Ablage-Ordner (Altbestand wie
  „bildung", „IT11b") stehen nicht mehr im Baum und nicht mehr in der Wurzelliste;
  dort ist 1:1 der Inhalt von `/home/nasadmin/Sync` zu sehen. Der Sync-Bereich führt
  weiterhin Ordner und Dateien, die Pfadleiste beginnt bei „Alle Dateien".
- **„Neue Datei" legt im Sync Textdateien an** (`.md`, `.txt`, `.csv`, `.html`) statt
  still in die Ablage zu schreiben; Word, Excel und PowerPoint bleiben der Ablage
  vorbehalten und werden im Dialog nicht mehr angeboten. Neuer Endpunkt
  `POST /api/nas/datei` (201, bei vorhandenem Namen 409).
- Die eigenen Dateien bleiben unverändert in der Ablage (nichts gelöscht); sie
  sind über Suche und Sammelablage erreichbar, aber nicht mehr im Dateibaum.

### Behoben
- **Alte Auswahl aus der Ablage** (`eduplanner.tree.selected`) zeigte nach dem Update
  weiter einen Altbestands-Ordner samt Inhalt. Wird jetzt verworfen, sobald das
  NAS-Konto angemeldet ist.

## [3.4.1] — 16.12.2026

### Geändert
- **Kein Knoten „Sync-Ordner" mehr.** Der Inhalt von `/home/nasadmin/Sync` steht
  jetzt in der obersten Ebene von „Dateien", direkt neben den eigenen Ordnern und
  Dateien — ein Baum, eine Liste, ein Zähler. Ordner aufklappen, Ordner anklicken,
  Dateien anklicken wie gewohnt; die Pfadleiste zeigt „Alle Dateien › IT › Netz".
- **Wurzelliste zählt den Sync mit.** Was im Sync auf der obersten Ebene liegt,
  steht auch in der Dateiliste rechts, nicht nur im Baum.
- **„Ordner erstellen" legt auch im Sync an** (über `/api/nas/ordner`). „Datei
  erstellen" bleibt der Ablage vorbehalten — der Sync kennt keine Office-Vorlagen,
  dort wird hochgeladen; der Hinweis sagt das jetzt statt zu schweigen.

### Behoben
- **Löschen aus dem Sync über den Baum** ging ins Leere: der Kontextmenü-Eintrag
  „In den NAS-Papierkorb" rief den Ablage-Endpunkt mit einer `nas:`-Kennung auf.
  Jetzt landet die Datei in `/volume3/education_planner/trash/nas/<Datum>`.
- **Doppelte Einträge beim Neuladen.** Nach dem Nachladen der obersten Sync-Ebene
  blieben die alten Zeilen stehen; der Filter griff nur auf den alten Elternknoten.
  Dabei fiel auf, dass ein geladener Unterordner die oberste Ebene aus dem Baum
  warf. Beides behoben (`nasEltern`, Filter je Ordner).

## [3.4.0] — 16.12.2026

### Neu
- **Der Sync-Ordner liegt im Dateibaum.** Statt der eigenen Seite `#/sync` hängt
  `/home/nasadmin/Sync` als Zweig „Sync-Ordner" mit Festplatten-Symbol in der
  Dateien-Seite: aufklappen, Ordner anklicken, Dateien anklicken — der Inhalt
  erscheint rechts im gewohnten Bereich. Geladen wird beim Aufklappen, damit ein
  großer Ordner den Baum nicht ausbremst. Umbenennen, Verschieben (auch per Ziehen),
  Hochladen und Löschen in den NAS-Papierkorb gehen weiter über dieselben Endpunkte;
  zwischen Ablage und Sync wird nicht verschoben, das sind zwei getrennte Orte.
- **„Bearbeiten" im Schuljahr.** Neben „Schuljahr" öffnet ein Knopf den ganzen
  Jahrgang in einem Dialog: Prüfungstypen mit Gewichtung anlegen, umbenennen,
  gewichten und löschen; Fächer eintragen; je Fach **mehrere Lehrkräfte**; je Fach
  ankreuzen, welche Prüfungstypen dort gelten. Gespeichert wird alles zusammen
  (`PUT /api/noten/jahre/:id/plan`, eine Transaktion).
- Fächer zeigen ihre Lehrkräfte unter dem Namen. Beim Eintragen einer Note stehen
  nur die Typen zur Wahl, die im Fach gelten — ohne Auswahl alle des Schuljahrs.

### Geändert
- Die Notenseite hat keine eigenen Dialoge „Typen" und „Fach" mehr; beides steckt im
  Bearbeiten-Dialog.
- Navigationspunkt „Sync-Ordner" entfällt, `#/sync` landet in der Dateien-Seite.

### Datenbank
- `fach_lehrer` (Lehrkräfte je Fach, sortiert) und `fach_typen` (Typauswahl je Fach);
  `initDb` legt beide idempotent an, `on delete cascade` räumt mit auf.

## [3.3.0] — 16.12.2026

### Neu
- **Sync-Ordner des NAS in der App.** Die Seite `#/sync` zeigt den Ordner
  `/home/nasadmin/Sync` so, wie er auf dem NAS liegt — mit Pfadleiste, Ordnern und
  Dateien. Angezeigt, geöffnet und geändert wird direkt am Original: es gibt keine
  Kopie in der App-Ablage, jede Änderung schreibt in die Datei, die Syncthing mit
  Laptop und Handy abgleicht.
- Textdateien (txt, md, csv, json, Code …) öffnen im Editor und speichern von selbst,
  kurz nach dem letzten Tastendruck. PDF, Bilder, Audio und Video erscheinen als
  Vorschau; alles andere lässt sich herunterladen.
- Upload vom Rechner oder Handy in 8-MB-Stücken, per Knopf oder per Ablegen im
  Fenster. Ordner anlegen, umbenennen, per Ziehen verschieben und löschen; Löschen
  legt das Objekt in den NAS-Papierkorb (`/volume3/education_planner/trash/nas/<datum>`),
  statt es zu vernichten.
- **Zugriff strikt auf ein Konto.** `NAS_USER` nennt die eine Adresse; nur sie sieht
  den Punkt „Sync-Ordner" in der Navigation, alle anderen bekommen von der API 403 —
  auch Administratoren. Keine Freigaben, keine Vererbung, keine zweite Datenhaltung.

### Geändert
- **Compose:** `/home/nasadmin/Sync` liegt als `/data/sync` im App-Container
  (`SYNC_DIR`), dazu `NAS_ROOT`, `NAS_USER`, `NAS_UID`, `NAS_GID`. Neu geschriebene
  Dateien gehören 1000:10 mit 0664/2775 — sonst schreibt der Abgleich gegen root an.
- Upload und Papierkorb rechnen mit zwei Dateisystemen: `/data/tmp` und der
  Sync-Ordner liegen auf verschiedenen Volumes, ein `rename` scheitert dort mit
  EXDEV. Beides kopiert deshalb und räumt danach auf.


## [3.2.0] — 16.12.2026

### Geändert
- **Anmerkungen im PDF sind jetzt eine eigene Ebene** und liegen beim Server statt im
  Dokument. Damit bleibt jede Stelle dauerhaft bearbeitbar: verschieben, Text ändern,
  wegnehmen, Breite ziehen. Bisher wurden Striche und Texte mit pdf-lib ins Blatt
  geschrieben — danach waren sie Teil des Papiers und ließen sich nicht mehr ändern.
- **Automatisches Sichern statt Speichern-Knopf.** Kurz nach der letzten Änderung (spätestens
  nach acht Sekunden Dauerzeichnen) geht der Stand von selbst an den Server; die Leiste zeigt
  „speichert …" und „gespeichert". Beim Verlassen der Seite wird noch gesichert.
- **Textstellen tragen einen Kasten ohne Füllung**, sind als Ganzes zu ziehen und an der rechten
  Kante in der Breite zu verstellen. Der Text bricht dabei neu um; umgebrochen wird erst beim
  Zeichnen, nicht beim Speichern. Der Kasten ist eine Bedienhilfe und erscheint nicht im Export.
- **Noten: Prüfungstypen je Schuljahr** mit eigener Gewichtung (z. B. Schulaufgabe 1, Ex 0,5).
  Beim Eintragen kommt die Gewichtung aus dem Typ und ist nicht änderbar; wird die Gewichtung
  eines Typs geändert, übernehmen ihn alle Noten dieses Typs.
- **draw.io-Dateien haben einen Zeichnungseditor.** Statt XML im Textfeld öffnet sich der
  Diagramm-Editor in einem Rahmen; gesichert wird automatisch. Die Adresse kommt vom Server
  (`DRAWIO_URL`, Voreinstellung `https://embed.diagrams.net`) — ein eigener
  `jgraph/drawio`-Container lässt sich damit ohne neuen Bau eintragen.

### Behoben
- Ein gespeichertes PDF ließ sich nicht weiterbearbeiten (weil die Anmerkungen im Blatt steckten).
- Umbrüche standen fest im Text, dadurch blieb eine verbreiterte Textstelle schmal.

## [3.1.1] — 16.12.2026

### Behoben
- Eine Textstelle war nach dem Wegklicken nicht mehr zu bearbeiten: Ein Klick mit dem
  Textwerkzeug legte eine neue, leere Stelle über die alte, statt sie zu öffnen. Jetzt öffnet
  ein Klick auf vorhandenen Text genau diesen — mit Textwerkzeug wie mit „Auswahl", der Zeiger
  zeigt es an. Anlegen geht weiterhin auf freier Fläche, Verschieben durch Ziehen.
- Das Eingabefeld lag als weiße Fläche mit Rahmen, Schatten und 220 px Mindestbreite über dem
  Blatt und ragte über den Text. Jetzt ist es unsichtbar — kein Grund, kein Rahmen, kein
  Innenabstand, kein Platzhalter — und wächst mit dem Text, endet aber am Blattrand: nur Cursor
  und Text stehen auf der Seite, wie im Reader.

### Geändert
- Getippter Text steht sofort in der Anmerkung; das Abschließen bricht nur noch auf Blattbreite
  um. Damit geht nichts verloren, wenn man danach die Seite wechselt, ein Werkzeug wählt oder
  speichert. `Esc` verwirft die Änderung, `Enter` oder ein Klick daneben behält sie.
- „Fertig"/„Abbrechen" erscheinen nur noch am Finger; mit Maus und Tastatur genügen Enter, Esc
  und der Klick daneben.

## [3.0.3] — 14.12.2026

### Behoben
- Scrollen im Dateibaum zog die ganze Ansicht mit: Der Rahmen (`.app`, `.haupt`) wuchs mit dem
  Inhalt (`min-height: 100dvh`), deshalb bekam der Baum keinen eigenen Scrollbereich. Jetzt hat
  die App feste Fensterhöhe; es scrollt nur noch der Baum bzw. die Dateiliste, Kopfzeile und
  Aktionsknöpfe bleiben stehen. Gilt auch für den Baum im Handy-Ausklapper.

### Geändert
- Vier Aktionen über dem Baum als 2×2-Raster mit vollständigen Beschriftungen: Datei erstellen |
  Datei hochladen, darunter Ordner erstellen | Ordner hochladen. Vorher standen dort ein
  Vorrang-Knopf „Neuer Ordner" und eine Dreierreihe „Datei · Upload · Ordner", bei der nicht
  erkennbar war, ob angelegt oder hochgeladen wird. Baumspalte 18 statt 17 rem, damit beide
  Beschriftungen in eine Zeile passen.
- Das Blatt „Neu" am Handy trägt dieselben vier Beschriftungen in derselben Reihenfolge.

## [3.0.2] — 14.12.2026

### Geändert
- Hauptansicht zeigt nur noch die Dateien des gewählten Ordners. Die Unterordner standen dort
  bis 3.0.1 zusätzlich als Kacheln, obwohl sie im Baum direkt daneben stehen.
- Der Pfad oben ist klickbar: „Alle Dateien" und jeder Ordnername führt zurück bzw. tiefer,
  damit die Ordner auch ohne Kacheln erreichbar sind.
- Dateibaum deutlich dichter: Zeile 24 statt 44 px, Einzug 10 statt 14 px je Ebene, kleinerer
  Klappknopf. Auf Touch-Geräten bleibt die Zeile bei 44 px.

## [3.0.1] — 14.12.2026

### Behoben
- Noten am Handy: Schnitt, Fächer und Einzelnoten standen untereinander in drei hohen Karten.
  Sie stehen jetzt in einer Reihe, der Papierkorb fürs Schuljahr darunter rechts.
- Suche und Einstellungen laufen auf schmaler Spalte statt über die ganze Fensterbreite.

## [3.0.0] — 14.12.2026

Kompletter UI/UX-Umbau („Kladde"). Gleiche Daten, gleiche API, neue Oberfläche — die
Akzentfarbe ist von Schieferblau auf Indigo gewechselt, der Symbolsatz neu gebaut.

### Geändert
- **Navigation**: Statt zehn Pillen in der Kopfzeile gibt es eine feste Seitenleiste mit
  Gruppen (Arbeit, Austausch, Finden, System) ab 1024 px und am Handy eine Leiste mit fünf
  Zielen plus „Mehr"-Blatt. Der Name des Bereichs steht in der Kopfzeile.
- **Farben und Schrift**: neues Token-Set in `src/design/tokens.css` (OKLCH, Akzent H 285,
  hell und dunkel von Anfang an). Die Serifen-Überschriften sind weg, eine Sans trägt alles,
  Zahlen stehen in einer Mono-Schrift.
- **Gerüst**: `src/design/ui.css` mit einheitlichen Flächen, Knöpfen, Feldern, Reitern,
  Dialogen und Blättern; Trefferflächen 44 px, mobil 48 px, `100dvh`, Safe-Area.
- **Dateien**: Ordner als Kacheln, Dateien als Liste mit Größe und Datum, Brotkrumen-Leiste
  mit Zähler; am Handy ein „Neu"-Knopf mit Blatt für Ordner, Datei, Upload und Ordner-Upload.
- **Kalender**: Monatsraster mit sichtbaren Zellen, Tagesnummer, Terminen als Balken und Text
  statt einzelner Punkte; Wochen-/Monatsumschalter als Segment, Tagesagenda als Terminzeile.
- **Noten**: Schuljahr als Segment, Schnitt/Fächer/Einzelnoten als Kennzahlen, Fächer als
  Karten mit Kopffläche und eigener Notenzeile.
- **Dialoge und Menüs**: eigenes Dialog- und Rechtsklick-Menü statt Browser-Optik; am Handy
  kommt der Dialog von unten.
- **Symbole**: neuer Satz in Indigo aus einer Quelle (`scripts/icons-bauen.py`) für Web,
  APK (Launcher, Adaptive, Monochrom, Splash, Benachrichtigung), Windows und Store.

### Behoben
- Die APK hieß im Launcher „Bildung" und trug im `twa-manifest.json` noch den Namen
  „Score" aus einem fremden Projekt; jetzt „Education Planner" bzw. „Education".
- Es gibt jetzt eine Messung für die Oberfläche (`scripts/pruef-ui.mjs`): Querscrollen,
  Trefferflächen, Textkontrast und JavaScript-Fehler über zehn Seiten bei 360, 390, 768 und
  1440 px in beiden Designs.

## [2.1.2] — 13.12.2026

### Behoben
- Berichtsheft-Wochen erschienen im Stundenplanraster als Block um 08:00. Sie sind keine
  Unterrichtsstunden und stehen jetzt nur in Kalender, Tagesagenda und eigener Seite.

## [2.1.1] — 13.12.2026

### Hinzugefügt
- Administratoren können für ein Konto ein neues Passwort setzen (Schlüssel-Symbol in der
  Nutzerliste). Ohne Mailserver ist das der einzige Weg aus einem vergessenen Passwort; alle
  Sitzungen des Kontos werden dabei ungültig.

### Geändert
- Der Kalender zeigt, warum der Stundenplan fehlt, wenn WebUntis die Anmeldung ablehnt, und
  verlinkt auf die Einstellungen. Vorher blieb nur ein leerer Plan ohne Begründung.

## [2.1.0] — 13.12.2026

### Hinzugefügt
- **WebUntis-Zugang je Nutzer** statt einer Server-Variable: Die Einstellungen haben eine
  Schulsuche (offene WebUntis-Abfrage), Anmeldung mit Benutzer und Passwort, Status mit
  Klasse und letzter Prüfung, Prüfen und Trennen. Das Passwort liegt AES-256-GCM
  verschlüsselt in der Datenbank und wird nie zurückgegeben.
- **Seite Einstellungen** (`#/einstellungen`): WebUntis, Kalender-Abo-Link, Darstellung
  hell/dunkel, Konto. Der Kalender verweist ohne Zugang dorthin statt auf eine
  Server-Einstellung.

### Geändert
- Stundenplan-Cache je Nutzer geschlüsselt — vorher global nach Datum, wodurch mehrere
  Nutzer sich denselben Plan geteilt hätten. Namenslisten ebenso je Nutzer, Sitzung wird
  bei Ablauf einmal erneuert.
- Designwechsel wirkt sofort; der bisherige Neuladen der Seite entfällt.

## [2.0.2] — 13.12.2026

### Behoben
- Fehlerhafte IDs in der URL (z. B. eine alte Lesezeichen-ID) ließen Anfragen ohne
  Antwort stehen und endeten nach zwei Minuten im 524. Alle Router laufen jetzt über den
  Fehler-Wrapper und antworten sofort mit 500.


## [2.0.1] — 13.12.2026

### Hinzugefügt
- Der Assistent kann Noten und Kalendertermine lesen, eintragen und löschen
  (Werkzeuge `noten` und `termine`), passend zu den neuen Bereichen.


## [2.0.0] — 13.12.2026

### Hinzugefügt
- **Kalender** mit Monatsraster, Tagesagenda und Einträgen für Termin, Prüfung und
  Berichtsheft. WebUntis-Stundenplan und Prüfungen werden live gelesen (JSON-RPC plus
  REST-API, zehn Minuten Cache) und erscheinen als schreibgeschützte Einträge.
- **iCal-Abo** je Nutzer (`/ical/<token>`): Stundenplan, Prüfungen, Berichtshefte und
  eigene Termine in einem Feed, abonnierbar in Google Kalender. Token overrides per Knopf,
  Abo löschbar.
- **Notenbereich** mit Schuljahren, Fächern und Einzelnoten. System je Schuljahr: Noten
  1–6 oder Punkte 0–15 (umgerechnet mit 1 + (15 − Punkte) / 3). Gewicht je Eintrag,
  Schnitt je Fach und Schuljahr.
- **Sammelablage** als fester Ordner je Nutzer mit eigener Ansicht: hochladen, sammeln,
  per „Einpflegen" in den Baum verschieben.
- **Chat** mit direkten Unterhaltungen und Gruppen, Ungelesen-Zähler, Dateiversand als
  Verweis — Empfänger bekommen automatisch Leserecht. Abfrage alle fünf Sekunden.
- **Datei-Reiter** über dem Dokument und **Splitscreen** mit zwei offenen Dokumenten
  nebeneinander ab 768 px.
- Untere Leiste am Handy führt jetzt Dateien, Kalender, Noten, Chat und „Mehr".

### Geändert
- `.drawio` öffnet als XML-Text im Editor statt im Office-Editor (der konnte es nicht).
- Handy: Office-Dokumente und PDFs öffnen schreibgeschützt. Die Rechte entscheidet der
  Server, weil sie im signierten ONLYOFFICE-Token stecken.
- Dateien lassen sich aus dem Rechner direkt auf einen Ordner im Baum ziehen.

### Behoben
- Der Office-Editor füllte nur ein Drittel der Höhe, weil die Flex-Kette kein `h-full`
  hatte; iframe jetzt fensterhoch.
- Async-Fehler in Express-Handlern ließen Anfragen ohne Antwort hängen (524 nach zwei
  Minuten). Die neuen Router fangen sie ab und antworten mit 500.
- `DELETE /api/termine/feed` wurde von `/:id` abgefangen und warf einen UUID-Fehler.
- `X-Powered-By` entfernt.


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

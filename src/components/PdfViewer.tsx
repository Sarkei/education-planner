import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileDown, Loader2, Maximize2, Minus, Plus, ShieldAlert } from 'lucide-react';
import { api, getToken } from '../lib/api';
import { LEER, PdfZeichnen, type SeitenAnmerkungen, type Werkzeug } from './PdfZeichnen';
import {
  MARKER_FARBEN,
  MARKER_STAERKEN,
  PdfWerkzeuge,
  STIFT_FARBEN,
  STIFT_STAERKEN,
  TEXT_GROESSEN,
} from './PdfWerkzeuge';

/**
 * PDF-Ansicht mit pdf.js auf einer Leinwand.
 *
 * Vorher steckte das PDF in einem <iframe>. Auf dem Rechner rendert Chrome das
 * eingebaute PDF-Programm, deshalb sah es dort aus — auf Android (Chrome und
 * das in der App verbaute WebView) gibt es dieses Programm aber nicht: der
 * Rahmen bleibt schwarz. Eigenes Zeichnen funktioniert überall gleich und
 * erlaubt zusätzlich Zoom und Seitenwechsel.
 *
 * Die Datei wird über den kurzlebigen Token geladen (fetch, damit auch der
 * Fall ohne Header funktioniert); gezeichnet wird auf eine Leinwand.
 *
 * Die Anmerkungen liegen als eigene Ebene beim Server und werden kurz nach
 * jeder Änderung von selbst gesichert. Einen Speichern-Knopf gibt es nicht
 * mehr, und nichts wird ins PDF eingebrannt — deshalb bleibt jede Stelle
 * jederzeit verschiebbar, änderbar und löschbar. Wer das beschriftete Blatt
 * als Datei braucht, holt es über „PDF mit Anmerkungen".
 */

/** Breite einer Seite bei Zoom 1 (CSS-Pixel). */
const BASIS_BREITE = 820;
const ZOOM_SCHRITT = 1.25;
/** Nach der letzten Änderung so lange warten, dann sichern. */
const SICHERN_NACH_MS = 1_200;
/** Spätestens nach dieser Zeit sichern, auch bei Dauerzeichnen. */
const SICHERN_SPAETESTENS_MS = 8_000;
/** Takt der Abfrage, ob ein anderer Nutzer mitgezeichnet hat. */
const ZUSAMMENARBEIT_MS = 2_500;

/**
 * Zusatzdaten für pdf.js. Ohne diese Angaben fehlen Standardschriften,
 * Sonderzeichen-Tabellen und die Dekodierer für gescannte Bilder — dann bricht
 * das Zeichnen bei einem Teil der PDFs ab (leere oder schwarze Fläche).
 * Die Dateien kopiert `vite.config.ts` beim Bauen nach `dist/pdfjs/`.
 */
const DATEN = {
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
};

let pdfjsGeladen: Promise<typeof import('pdfjs-dist')> | null = null;

/**
 * pdf.js nachladen und den Arbeiter einrichten.
 *
 * Die normale Fassung braucht WebAssembly. Ältere Browser (und manche
 * WebViews) können das nicht — dort fällt das Zeichnen komplett aus und es
 * bleibt eine leere Fläche. Für diesen Fall gibt es die `legacy`-Fassung von
 * pdf.js, die ohne WebAssembly arbeitet. Deshalb wird die normale Fassung nur
 * dann genommen, wenn der Browser WebAssembly wirklich ausführen kann.
 */
async function ladePdfJs() {
  if (!pdfjsGeladen) {
    pdfjsGeladen = (async () => {
      const kannWasm = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
      const lib = kannWasm ? await import('pdfjs-dist') : await import('pdfjs-dist/legacy/build/pdf.mjs');
      const worker = kannWasm
        ? await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        : await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })();
  }
  return pdfjsGeladen;
}

type PdfDokument = {
  numPages: number;
  getPage: (nr: number) => Promise<{
    getViewport: (o: { scale: number }) => { width: number; height: number };
    render: (o: Record<string, unknown>) => { promise: Promise<void>; cancel: () => void };
  }>;
  destroy: () => Promise<void>;
};

export function PdfViewer({
  url,
  name,
  nodeId,
  syncPfad,
  darfBearbeiten = false,
}: {
  url: string;
  name: string;
  /** Kennung des Dokuments in der Ablage — daran hängen die Anmerkungen. */
  nodeId?: string;
  /**
   * Pfad im Sync-Ordner. Dort gibt es keine Knoten-Kennung, die Anmerkungen
   * hängen am Pfad (`/api/nas/annotate`). Genau eines von beiden wird gesetzt.
   */
  syncPfad?: string;
  /** Nur mit Schreibrecht erscheint die Werkzeugleiste. */
  darfBearbeiten?: boolean;
}) {
  /**
   * Wo die Zeichenebene liegt und unter welchem Schlüssel sie hier geführt
   * wird. Die Ablage spricht über den Knoten, der Sync-Ordner über den Pfad;
   * alles andere im Betrachter ist für beide gleich. Der Zusatz (`/stand`,
   * `/pdf`) muss vor die Abfrage — deshalb eine Funktion statt Textverkettung.
   */
  const notizUrl = (zusatz = '') =>
    nodeId
      ? `/nodes/${nodeId}/annotate${zusatz}`
      : syncPfad
        ? `/nas/annotate${zusatz}?pfad=${encodeURIComponent(syncPfad)}`
        : null;
  const kennung = nodeId ? `ablage:${nodeId}` : syncPfad ? `sync:${syncPfad}` : null;
  const adressen = { annotate: notizUrl(), stand: notizUrl('/stand'), pdf: notizUrl('/pdf') };
  const [dok, setDok] = useState<PdfDokument | null>(null);
  const [seite, setSeite] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(true);
  /** Zweiter Anlauf ohne WebAssembly, falls ein Bild nicht dekodiert werden konnte. */
  const [ohneWasm, setOhneWasm] = useState(false);
  const [gezeichnet, setGezeichnet] = useState(false);
  /**
   * Größe der gezeichneten Seite in CSS-Pixeln und der Faktor Punkte → Pixel.
   * Die Zeichenebene darüber braucht beides, um Striche richtig zu platzieren.
   */
  const [seitenGroesse, setSeitenGroesse] = useState({ breite: 0, hoehe: 0, skala: 1 });
  /** Anmerkungen je Seite; gespeichert wird in PDF-Punkten. */
  const [anmerkungen, setAnmerkungen] = useState<Record<number, SeitenAnmerkungen>>({});
  /**
   * Spiegel des Stands für die Rückgängig-Kette und für das Sichern. Ohne ihn
   * müsste jeder Aufruf den Stand aus einer Closure nehmen, die beim Zeichnen
   * längst veraltet ist — dann überschreibt ein schneller Strich den vorigen.
   */
  const anmerkungenStand = useRef<Record<number, SeitenAnmerkungen>>({});
  const verlauf = useRef<Array<Record<number, SeitenAnmerkungen>>>([]);
  const zukunft = useRef<Array<Record<number, SeitenAnmerkungen>>>([]);
  /** Damit die Knöpfe „Rückgängig/Wiederholen" dem Verlauf folgen. */
  const [kannZurueck, setKannZurueck] = useState(false);
  const [kannVor, setKannVor] = useState(false);
  const [werkzeug, setWerkzeug] = useState<Werkzeug>('auswahl');
  const [farbe, setFarbe] = useState(STIFT_FARBEN[0]);
  const [staerke, setStaerke] = useState(STIFT_STAERKEN[0]);
  const [textGroesse, setTextGroesse] = useState(TEXT_GROESSEN[1]);
  /** Zustand des automatischen Sicherns — der einzige Speicherhinweis. */
  const [zustand, setZustand] = useState<'gespeichert' | 'speichert' | 'offen'>('gespeichert');
  const [hinweis, setHinweis] = useState<string | null>(null);
  const leinwand = useRef<HTMLCanvasElement | null>(null);
  const aufgabe = useRef<{ cancel: () => void } | null>(null);

  /** Offene Änderungen, die noch nicht beim Server sind. */
  const ungesichert = useRef(false);
  /** Beginn der laufenden Änderungsserie — damit Dauerzeichnen nicht ewig wartet. */
  const serieStart = useRef(0);
  const sicherTimer = useRef<number | null>(null);
  /** Aktuelle Kennung und Adressen für das Sichern aus Timer- und Aufräumfunktionen. */
  const idStand = useRef(kennung);
  idStand.current = kennung;
  const urlStand = useRef(adressen);
  urlStand.current = adressen;
  /**
   * Zusammenarbeit mehrerer Nutzer: `letzterStand` ist der Zeitstempel, den der
   * Server zuletzt gemeldet hat (Grundlage der Konflikterkennung), `eigeneSeiten`
   * sammelt die Seiten, die hier seit dem letzten Sichern geändert wurden. Nur
   * die bleiben beim Zusammenführen stehen, alles andere kommt vom Server.
   */
  const letzterStand = useRef<string | null>(null);
  const eigeneSeiten = useRef<Set<number>>(new Set());
  const [mitleser, setMitleser] = useState<string | null>(null);

  /**
   * Anmerkungen laden. Sie liegen als eigener Stand beim Server; das PDF
   * selbst bleibt unverändert.
   */
  useEffect(() => {
    const adresse = urlStand.current.annotate;
    if (!adresse) return;
    let abgebrochen = false;
    setZustand('gespeichert');
    void (async () => {
      try {
        const daten = await api<{ seiten: Record<string, SeitenAnmerkungen>; gespeichert?: string | null }>(
          adresse,
        );
        if (abgebrochen) return;
        const geladen: Record<number, SeitenAnmerkungen> = {};
        for (const [nr, wert] of Object.entries(daten.seiten ?? {})) {
          geladen[Number(nr)] = { striche: wert.striche ?? [], texte: wert.texte ?? [] };
        }
        anmerkungenStand.current = geladen;
        verlauf.current = [];
        zukunft.current = [];
        ungesichert.current = false;
        letzterStand.current = daten.gespeichert ?? null;
        eigeneSeiten.current = new Set();
        setMitleser(null);
        setAnmerkungen(geladen);
        standMelden();
      } catch (e) {
        if (!abgebrochen) {
          setHinweis(e instanceof Error ? e.message : 'Anmerkungen konnten nicht geladen werden.');
        }
      }
    })();
    return () => {
      abgebrochen = true;
    };
  }, [kennung]);

  /** Anmerkungen sichern: der Stand ersetzt beim Server alles zu diesem Dokument. */
  const sichere = useCallback(async () => {
    const adresse = urlStand.current.annotate;
    if (!adresse || !ungesichert.current) return;
    const seiten = Object.entries(anmerkungenStand.current)
      .map(([nr, a]) => ({ seite: Number(nr), striche: a.striche, texte: a.texte }))
      .filter((s) => s.striche.length || s.texte.length);
    ungesichert.current = false;
    setZustand('speichert');
    try {
      const antwort = await api<{ gespeichert?: string | null }>(adresse, {
        method: 'PUT',
        body: { seiten, stand: letzterStand.current },
      });
      letzterStand.current = antwort.gespeichert ?? null;
      eigeneSeiten.current = new Set();
      serieStart.current = 0;
      setZustand(ungesichert.current ? 'offen' : 'gespeichert');
    } catch (e) {
      ungesichert.current = true;
      setZustand('offen');
      const status = (e as { status?: number }).status;
      if (status === 409) {
        // Ein anderer Nutzer hat inzwischen gezeichnet: zusammenführen, dann erneut.
        await holeFremdenStand();
        setZustand('offen');
        if (sicherTimer.current) window.clearTimeout(sicherTimer.current);
        sicherTimer.current = window.setTimeout(() => void sichere(), 400);
        return;
      }
      setHinweis(e instanceof Error ? e.message : 'Anmerkungen nicht gesichert — nächster Versuch folgt.');
      // Erneut versuchen, solange die Seite offen bleibt.
      if (sicherTimer.current) window.clearTimeout(sicherTimer.current);
      sicherTimer.current = window.setTimeout(() => void sichere(), 5_000);
    }
  }, []);

  /** Nach jeder Änderung: kurz warten, dann sichern (bei Dauerbetrieb spätestens nach 8 s). */
  function planeSicherung() {
    if (!darfBearbeiten || !idStand.current) return;
    ungesichert.current = true;
    setZustand('offen');
    const jetzt = Date.now();
    if (!serieStart.current) serieStart.current = jetzt;
    if (sicherTimer.current) window.clearTimeout(sicherTimer.current);
    const spaet = jetzt - serieStart.current > SICHERN_SPAETESTENS_MS;
    sicherTimer.current = window.setTimeout(() => void sichere(), spaet ? 0 : SICHERN_NACH_MS);
  }

  // Beim Verlassen der Seite noch sichern — ohne Rückmeldung, aber ohne Verlust.
  useEffect(() => {
    function beimVerlassen() {
      const adresse = urlStand.current.annotate;
      if (!adresse || !ungesichert.current) return;
      const token = getToken();
      if (!token) return;
      const seiten = Object.entries(anmerkungenStand.current)
        .map(([nr, a]) => ({ seite: Number(nr), striche: a.striche, texte: a.texte }))
        .filter((s) => s.striche.length || s.texte.length);
      void fetch(`/api${adresse}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ seiten }),
        keepalive: true,
      });
    }
    window.addEventListener('beforeunload', beimVerlassen);
    return () => {
      window.removeEventListener('beforeunload', beimVerlassen);
      if (sicherTimer.current) window.clearTimeout(sicherTimer.current);
      beimVerlassen();
    };
  }, []);

  /**
   * Fremden Stand holen und seitenweise zusammenführen.
   *
   * Der Server ersetzt beim Sichern den ganzen Stand; ohne Zusammenführen
   * würde die Seite eines zweiten Nutzers verschwinden, sobald der erste
   * speichert. Deshalb: Seiten, die hier seit dem letzten Sichern geändert
   * wurden, bleiben stehen (auch bewusst geleerte), alles andere kommt vom
   * Server.
   */
  async function holeFremdenStand(): Promise<void> {
    const adresse = urlStand.current.annotate;
    if (!adresse) return;
    try {
      const daten = await api<{ seiten: Record<string, SeitenAnmerkungen>; gespeichert?: string | null }>(
        adresse,
      );
      const zusammen: Record<number, SeitenAnmerkungen> = {};
      for (const [nr, wert] of Object.entries(daten.seiten ?? {})) {
        zusammen[Number(nr)] = { striche: wert.striche ?? [], texte: wert.texte ?? [] };
      }
      for (const nr of eigeneSeiten.current) {
        const lokal = anmerkungenStand.current[nr];
        if (lokal && (lokal.striche.length || lokal.texte.length)) zusammen[nr] = lokal;
        else delete zusammen[nr];
      }
      anmerkungenStand.current = zusammen;
      letzterStand.current = daten.gespeichert ?? null;
      setAnmerkungen(zusammen);
    } catch {
      /* stiller Fehlschlag — der nächste Takt versucht es erneut */
    }
  }

  /*
   * Zusammenarbeit mehrerer Nutzer: alle paar Sekunden fragen, ob sich der
   * Stand beim Server geändert hat. Nur dann wird die Zeichenebene geholt —
   * die Abfrage selbst ist ein paar Zahlen groß. Ohne das sah ein zweiter
   * Nutzer die Beiträge des ersten erst nach dem Neuladen.
   */
  useEffect(() => {
    const adresse = urlStand.current.stand;
    if (!adresse || !darfBearbeiten) return;
    let abgebrochen = false;
    const takt = window.setInterval(() => {
      if (abgebrochen || document.hidden) return;
      void (async () => {
        try {
          const stand = await api<{ stand: string | null; von: string | null }>(
            adresse,
          );
          if (abgebrochen || !stand.stand || stand.stand === letzterStand.current) return;
          await holeFremdenStand();
          if (!abgebrochen) setMitleser(stand.von ? `${stand.von} hat mitgezeichnet` : 'Stand zusammengeführt');
        } catch {
          /* nächster Takt */
        }
      })();
    }, ZUSAMMENARBEIT_MS);
    return () => {
      abgebrochen = true;
      window.clearInterval(takt);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kennung, darfBearbeiten]);

  // Dokument laden (die Bytes kommen über den Token-Link)
  useEffect(() => {
    let abgebrochen = false;
    setLaedt(true);
    setFehler(null);
    setDok(null);
    setSeite(1);
    setGezeichnet(false);

    void (async () => {
      try {
        const antwort = await fetch(url);
        if (!antwort.ok) throw new Error(`PDF konnte nicht geladen werden (${antwort.status}).`);
        const bytes = new Uint8Array(await antwort.arrayBuffer());
        const lib = await ladePdfJs();
        if (abgebrochen) return;
        const geladen = (await lib.getDocument({
          data: bytes,
          ...DATEN,
          ...(ohneWasm ? { useWasm: false } : {}),
        }).promise) as unknown as PdfDokument;
        if (abgebrochen) {
          /*
           * Wird die Datei gewechselt, während das Laden noch läuft, landet das
           * Dokument hier. `destroy` ist dann je nach Stand der Lade-Kette noch
           * nicht vorhanden — ein direkter Aufruf wirft „x.destroy is not a
           * function" und reißt die ganze App ab (leere Seite, schwarzer
           * Bereich). Deshalb prüfen statt annehmen.
           */
          if (typeof geladen?.destroy === 'function') void geladen.destroy();
          return;
        }
        setDok(geladen);
      } catch (e) {
        if (!abgebrochen) {
          const meldung = e instanceof Error ? e.message : 'PDF konnte nicht geöffnet werden.';
          setFehler(/invalid pdf|keine pdf/i.test(meldung) ? 'Die Datei ist kein gültiges PDF.' : meldung);
        }
      } finally {
        if (!abgebrochen) setLaedt(false);
      }
    })();

    return () => {
      abgebrochen = true;
    };
  }, [url, ohneWasm]);

  // Aktuelle Seite zeichnen
  useEffect(() => {
    if (!dok || !leinwand.current) return;
    let abgebrochen = false;

    void (async () => {
      try {
        aufgabe.current?.cancel();
        const p = await dok.getPage(Math.min(Math.max(1, seite), dok.numPages));
        if (abgebrochen) return;

        // Auf die verfügbare Breite einpassen, aber nie über den Zoom hinaus
        const eltern = leinwand.current?.parentElement;
        const verfuegbar = Math.max(240, (eltern?.clientWidth ?? BASIS_BREITE) - 32);
        const roh = p.getViewport({ scale: 1 });
        const skala = Math.min(verfuegbar / roh.width, 3) * zoom;
        const viewport = p.getViewport({ scale: skala });

        const canvas = leinwand.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const kontext = canvas.getContext('2d');
        if (!kontext) return;
        // Weißer Grund: ohne ihn bleibt die Fläche durchsichtig und wirkt auf
        // dunklem Hintergrund schwarz, wenn das PDF keinen eigenen Grund malt.
        kontext.setTransform(dpr, 0, 0, dpr, 0, 0);
        kontext.fillStyle = '#ffffff';
        kontext.fillRect(0, 0, viewport.width, viewport.height);

        const lauf = p.render({ canvasContext: kontext, viewport } as Record<string, unknown>);
        aufgabe.current = lauf;
        await lauf.promise;
        aufgabe.current = null;
        if (!abgebrochen) {
          setGezeichnet(true);
          // Für die Zeichenebene und die Umrechnung in PDF-Punkte.
          setSeitenGroesse({ breite: Math.floor(viewport.width), hoehe: Math.floor(viewport.height), skala });
        }
      } catch (e) {
        if (abgebrochen || (e instanceof Error && /cancel/i.test(e.message))) return;
        const meldung = e instanceof Error ? e.message : 'Seite konnte nicht gezeichnet werden.';
        /*
         * Scheitert das Zeichnen an einem Bildformat (JPEG2000, JBIG2), hilft
         * oft der zweite Anlauf ohne die WebAssembly-Dekodierer: pdf.js nimmt
         * dann die eingebaute Notlösung. Deshalb nur einmal umschalten.
         */
        if (!ohneWasm && /jpx|jbig2|wasm|decode|image/i.test(meldung)) {
          setOhneWasm(true);
          return;
        }
        setFehler(`Seite ${seite} konnte nicht gezeichnet werden: ${meldung}`);
      }
    })();

    return () => {
      abgebrochen = true;
    };
  }, [dok, seite, zoom, ohneWasm]);

  // Beim Schließen aufräumen — `destroy` nur aufrufen, wenn es wirklich da ist.
  useEffect(
    () => () => {
      aufgabe.current?.cancel();
      if (typeof dok?.destroy === 'function') void dok.destroy();
    },
    [dok],
  );

  const weiter = useCallback(
    (schritt: number) => setSeite((s) => Math.min(Math.max(1, s + schritt), dok?.numPages ?? 1)),
    [dok],
  );

  /** Meldet den Knöpfen, ob es vor und zurück etwas gibt. */
  function standMelden() {
    setKannZurueck(verlauf.current.length > 0);
    setKannVor(zukunft.current.length > 0);
  }

  /** Einen Schritt in den Rückgängig-Verlauf legen (ganzer Strich, ganze Radierfahrt). */
  function merken() {
    verlauf.current.push(anmerkungenStand.current);
    if (verlauf.current.length > 60) verlauf.current.shift();
    zukunft.current = [];
  }

  /**
   * Anmerkungen dieser Seite ändern.
   *
   * `mitVerlauf: false` gilt für Zwischenschritte einer Bewegung (ein Strich
   * wächst bei jedem Messpunkt) — dort wird nur einmal am Anfang gemerkt.
   * Gibt die Änderungsfunktion denselben Stand zurück, ist nichts passiert und
   * der Verlauf bleibt unberührt.
   */
  function aendereSeite(f: (alt: SeitenAnmerkungen) => SeitenAnmerkungen, mitVerlauf = true) {
    const gesamt = anmerkungenStand.current;
    const altSeite = gesamt[seite] ?? LEER;
    const neuSeite = f(altSeite);
    if (neuSeite === altSeite) return;
    if (mitVerlauf) merken();
    eigeneSeiten.current.add(seite);
    const neu = { ...gesamt, [seite]: neuSeite };
    anmerkungenStand.current = neu;
    setAnmerkungen(neu);
    if (mitVerlauf) standMelden();
    planeSicherung();
  }

  const zurueck = useCallback(() => {
    const vorher = verlauf.current.pop();
    if (!vorher) return;
    zukunft.current.push(anmerkungenStand.current);
    anmerkungenStand.current = vorher;
    setAnmerkungen(vorher);
    standMelden();
    planeSicherung();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const vor = useCallback(() => {
    const naechster = zukunft.current.pop();
    if (!naechster) return;
    verlauf.current.push(anmerkungenStand.current);
    anmerkungenStand.current = naechster;
    setAnmerkungen(naechster);
    standMelden();
    planeSicherung();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Farben und Stärken passend zum Werkzeug: ein Marker in Tinte wäre ein Balken. */
  function waehleWerkzeug(w: Werkzeug) {
    setWerkzeug(w);
    if (w === 'marker') {
      if (!MARKER_FARBEN.includes(farbe)) setFarbe(MARKER_FARBEN[0]);
      if (!MARKER_STAERKEN.includes(staerke)) setStaerke(MARKER_STAERKEN[1]);
    } else {
      if (!STIFT_FARBEN.includes(farbe)) setFarbe(STIFT_FARBEN[0]);
      if (w === 'stift' && !STIFT_STAERKEN.includes(staerke)) setStaerke(STIFT_STAERKEN[1]);
    }
  }

  // Tastatur: Strg+Z / Strg+Shift+Z und Esc. In einem Eingabefeld gilt das
  // eigene Rückgängig des Feldes — deshalb dort nicht eingreifen.
  useEffect(() => {
    if (!darfBearbeiten) return;
    function taste(e: KeyboardEvent) {
      const ziel = e.target as HTMLElement | null;
      if (ziel && (ziel.tagName === 'TEXTAREA' || ziel.tagName === 'INPUT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) vor();
        else zurueck();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        vor();
        return;
      }
      if (e.key === 'Escape') setWerkzeug('auswahl');
    }
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [darfBearbeiten, vor, zurueck]);

  /**
   * Fassung mit eingebrannten Anmerkungen herunterladen.
   *
   * Vorher wurde dafür das Original überschrieben — danach ließ sich nichts
   * mehr ändern. Jetzt entsteht die beschriftete Fassung als Kopie auf Abruf;
   * das Dokument im Speicher bleibt unberührt.
   */
  async function exportiere() {
    const adresse = urlStand.current.pdf;
    if (!adresse) return;
    // Erst sichern, damit der Export den eben gezeichneten Stand enthält.
    if (ungesichert.current) {
      if (sicherTimer.current) window.clearTimeout(sicherTimer.current);
      await sichere();
      if (ungesichert.current) {
        setHinweis('Der Stand ist noch nicht gesichert — der Export ist unvollständig.');
        return;
      }
    }
    const token = getToken();
    const antwort = await fetch(`/api${adresse}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!antwort.ok) {
      setHinweis('PDF mit Anmerkungen konnte nicht erzeugt werden.');
      return;
    }
    const blob = await antwort.blob();
    const link = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = link;
    a.download = `${name.replace(/\.pdf$/i, '')} (beschriftet).pdf`;
    a.click();
    URL.revokeObjectURL(link);
  }

  if (fehler) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <ShieldAlert className="h-5 w-5 text-[var(--danger)]" />
        <p className="max-w-md text-[12.5px] font-medium text-[var(--danger)]">{fehler}</p>
        <p className="max-w-md text-[11px] text-muted">
          {name} — über den Knopf oben rechts lässt sich die Datei herunterladen und im PDF-Programm des Geräts öffnen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-soft)]">
      {hinweis && (
        <p className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--accent-soft)] px-3 py-1.5 text-[11.5px]">
          <span className="truncate">{hinweis}</span>
          <button className="btn btn-ghost !px-1.5 !py-0.5" onClick={() => setHinweis(null)} title="Hinweis schließen">
            ×
          </button>
        </p>
      )}
      {mitleser && (
        <p className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--accent-soft)] px-3 py-1.5 text-[11.5px]">
          <span className="truncate">{mitleser}</span>
          <button
            className="btn btn-ghost !px-1.5 !py-0.5"
            onClick={() => setMitleser(null)}
            title="Hinweis schließen"
          >
            ×
          </button>
        </p>
      )}
      {dok && darfBearbeiten && !fehler && (
        <PdfWerkzeuge
          werkzeug={werkzeug}
          setWerkzeug={waehleWerkzeug}
          farbe={farbe}
          setFarbe={setFarbe}
          staerke={staerke}
          setStaerke={setStaerke}
          textGroesse={textGroesse}
          setTextGroesse={setTextGroesse}
          zurueck={zurueck}
          vor={vor}
          kannZurueck={kannZurueck}
          kannVor={kannVor}
          seiteLeeren={() => aendereSeite(() => LEER)}
          zustand={zustand}
          darfBearbeiten={darfBearbeiten}
        />
      )}

      <div className="flex flex-1 items-start justify-center overflow-auto p-4">
        {laedt && !dok ? (
          <div className="flex items-center gap-2 self-center text-[12px] text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> PDF wird geladen …
          </div>
        ) : (
          <>
            <div className="relative" style={{ width: seitenGroesse.breite || undefined, height: seitenGroesse.hoehe || undefined }}>
              <canvas
                ref={leinwand}
                className={`block max-w-full rounded-lg bg-white shadow-lg ${gezeichnet ? '' : 'min-h-[40vh] min-w-[70%]'}`}
              />
              {gezeichnet && seitenGroesse.breite > 0 && (
                <PdfZeichnen
                  breite={seitenGroesse.breite}
                  hoehe={seitenGroesse.hoehe}
                  skala={seitenGroesse.skala}
                  seite={seite}
                  eigene={anmerkungen[seite] ?? LEER}
                  aendere={aendereSeite}
                  merken={merken}
                  werkzeug={werkzeug}
                  farbe={farbe}
                  staerke={staerke}
                  textGroesse={textGroesse}
                  darfBearbeiten={darfBearbeiten}
                />
              )}
            </div>
            {dok && !gezeichnet && !fehler && (
              <div className="pointer-events-none absolute flex items-center gap-2 text-[12px] text-muted">
                <Loader2 className="h-4 w-4 animate-spin" /> Seite wird gezeichnet …
              </div>
            )}
          </>
        )}
      </div>

      {dok && (
        <div className="flex flex-wrap items-center justify-center gap-1 border-t border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-[11.5px]">
          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={() => weiter(-1)}
            disabled={seite <= 1}
            title="Vorige Seite"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[5.5rem] text-center tabular-nums text-muted">
            Seite {seite} von {dok.numPages}
          </span>
          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={() => weiter(1)}
            disabled={seite >= dok.numPages}
            title="Nächste Seite"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <span className="mx-2 hidden h-4 w-px bg-[var(--line)] sm:block" />

          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={() => setZoom((z) => Math.max(0.5, z / ZOOM_SCHRITT))}
            title="Kleiner"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[3rem] text-center tabular-nums text-muted">{Math.round(zoom * 100)} %</span>
          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={() => setZoom((z) => Math.min(4, z * ZOOM_SCHRITT))}
            title="Größer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button className="btn btn-ghost !px-2 !py-1" onClick={() => setZoom(1)} title="Originalgröße">
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <a
            className="btn btn-ghost !px-2 !py-1"
            href={url}
            download={name}
            title="Originaldatei herunterladen"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
          {darfBearbeiten && adressen.annotate && (
            <button
              className="btn btn-ghost !px-2 !py-1"
              onClick={() => void exportiere()}
              title="PDF mit den Anmerkungen herunterladen (Kopie, das Original bleibt unberührt)"
            >
              <FileDown className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

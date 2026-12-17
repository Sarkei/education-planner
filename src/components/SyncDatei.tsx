import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Check, Download, File, Loader2, X } from 'lucide-react';
import { api, apiBlob } from '../lib/api';
import { PdfViewer } from './PdfViewer';

/**
 * Eine Datei aus dem Sync-Ordner im Hauptbereich — als Reiter wie jede andere
 * Datei, nicht als Fenster über der Liste.
 *
 * Die Datei liegt nicht in der Ablage der App: gelesen und geschrieben wird
 * direkt auf dem NAS (`/api/nas`), also in dem Stand, den Syncthing teilt.
 * Text bekommt denselben Editor wie der übrige Planner und sichert von selbst;
 * PDF, Bild, Ton und Video eine Vorschau; alles andere lässt sich herunterladen.
 *
 * PDFs sind hier genauso bearbeitbar wie in der Ablage: Text, Stift und Marker
 * liegen als eigene Ebene beim Server, am Pfad statt an einer Knoten-Kennung.
 * Die Originaldatei bleibt Byte für Byte unverändert — wichtig, weil Syncthing
 * jede Änderung sofort an alle Geräte verteilt.
 */

/** Ab dieser Größe keine Vorschau laden — der Browser würde daran ersticken. */
const VORSCHAU_GRENZE = 80 * 1024 * 1024;
/** Nach dieser Pause still sichern, wie im übrigen Planner. */
const SPEICHERN_NACH_MS = 900;

const BILD_ENDUNGEN = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'heic'];
const TON_ENDUNGEN = ['mp3', 'm4a', 'opus', 'ogg', 'wav', 'flac', 'aac'];
const VIDEO_ENDUNGEN = ['mp4', 'webm', 'mkv', 'mov', 'm4v'];
const TEXT_ENDUNGEN = [
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yml', 'yaml', 'xml', 'drawio', 'log', 'tex',
  'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'py', 'sh', 'bash', 'ini', 'conf', 'cfg',
  'toml', 'sql', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'go', 'rs', 'gradle',
  'properties', 'env', 'gitignore',
];

export type SyncDateiAngabe = { name: string; groesse: number; geaendert: string; art: string };

/** Art aus der Endung — Rückfall, wenn der Baum den Eintrag (noch) nicht kennt. */
function artAusName(name: string): string {
  const endung = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  if (!endung) return 'datei';
  if (BILD_ENDUNGEN.includes(endung)) return 'bild';
  if (endung === 'pdf') return 'pdf';
  if (TON_ENDUNGEN.includes(endung)) return 'audio';
  if (VIDEO_ENDUNGEN.includes(endung)) return 'video';
  if (TEXT_ENDUNGEN.includes(endung)) return 'text';
  return 'datei';
}

function groesseText(bytes: number): string {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace('.', ',')} GB`;
  if (mb >= 1) return `${mb.toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function zeitText(iso: string): string {
  if (!iso) return '';
  const datum = new Date(iso);
  if (Number.isNaN(datum.getTime())) return '';
  return `${datum.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${datum.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
}

export function SyncDatei({ pfad, angabe = null, onClose }: {
  /** Pfad im Sync-Ordner, z. B. `IT/Netz/plan.pdf`. */
  pfad: string;
  /** Größe, Datum und Art aus dem Baum — fehlt nach dem Neuladen einer alten Ansicht. */
  angabe?: SyncDateiAngabe | null;
  onClose?: () => void;
}) {
  const name = angabe?.name ?? pfad.split('/').pop() ?? pfad;
  const art = angabe?.art && angabe.art !== 'datei' ? angabe.art : artAusName(name);

  const [text, setText] = useState('');
  const [schmutzig, setSchmutzig] = useState(false);
  const [speichert, setSpeichert] = useState(false);
  const [gespeichert, setGespeichert] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [zustand, setZustand] = useState<'laedt' | 'bereit' | 'keine' | 'fehler'>('laedt');
  const [fehler, setFehler] = useState<string | null>(null);
  const [groesse, setGroesse] = useState(angabe?.groesse ?? 0);
  const [geaendert, setGeaendert] = useState(angabe?.geaendert ?? '');
  const [herunterlaedt, setHerunterlaedt] = useState(false);
  const textStand = useRef('');
  textStand.current = text;
  /**
   * Zuletzt erzeugter Blob-Link. Er wird erst freigegeben, wenn ein neuer an
   * seine Stelle tritt oder die Ansicht verschwindet — sonst reißt der Abruf
   * von pdf.js mitten im Laden ab („net::ERR_FILE_NOT_FOUND").
   */
  const blobRef = useRef<string | null>(null);

  function neuenBlobLink(blob: Blob): string {
    if (blobRef.current) URL.revokeObjectURL(blobRef.current);
    blobRef.current = URL.createObjectURL(blob);
    return blobRef.current;
  }

  useEffect(
    () => () => {
      if (blobRef.current) {
        URL.revokeObjectURL(blobRef.current);
        blobRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    let abgebrochen = false;
    setZustand('laedt');
    setFehler(null);
    setText('');
    setSchmutzig(false);
    setGespeichert(null);
    setUrl(null);

    void (async () => {
      try {
        if (art === 'text') {
          const daten = await api<{ text: string; groesse?: number; geaendert?: string }>(
            `/nas/text?pfad=${encodeURIComponent(pfad)}`,
          );
          if (abgebrochen) return;
          setText(daten.text);
          if (typeof daten.groesse === 'number') setGroesse(daten.groesse);
          if (daten.geaendert) setGeaendert(daten.geaendert);
          setZustand('bereit');
          return;
        }
        if (['pdf', 'bild', 'audio', 'video'].includes(art)) {
          if (groesse > VORSCHAU_GRENZE) {
            setZustand('keine');
            return;
          }
          const blob = await apiBlob(`/nas/roh?pfad=${encodeURIComponent(pfad)}`);
          if (abgebrochen) return;
          setUrl(neuenBlobLink(blob));
          setZustand('bereit');
          return;
        }
        setZustand('keine');
      } catch (e) {
        if (abgebrochen) return;
        setZustand('fehler');
        setFehler(e instanceof Error ? e.message : 'Die Datei ließ sich nicht öffnen.');
      }
    })();

    return () => {
      abgebrochen = true;
    };
    // `groesse` kommt aus dem Baum und ändert sich nur, wenn dieselbe Datei neu vermessen wurde.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pfad, art]);

  // Automatisch sichern — wie im übrigen Planner, kein Speichern-Knopf.
  useEffect(() => {
    if (!schmutzig || art !== 'text') return;
    const lauf = window.setTimeout(async () => {
      setSpeichert(true);
      try {
        const daten = await api<{ groesse?: number; geaendert?: string }>(
          `/nas/text?pfad=${encodeURIComponent(pfad)}`,
          {
            method: 'PUT',
            raw: new Blob([textStand.current], { type: 'text/plain' }),
            contentType: 'text/plain; charset=utf-8',
          },
        );
        if (typeof daten?.groesse === 'number') setGroesse(daten.groesse);
        if (daten?.geaendert) setGeaendert(daten.geaendert);
        setGespeichert(new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }));
        setFehler(null);
        setZustand('bereit');
      } catch (e) {
        setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen.');
      } finally {
        setSpeichert(false);
        setSchmutzig(false);
      }
    }, SPEICHERN_NACH_MS);
    return () => window.clearTimeout(lauf);
  }, [text, schmutzig, pfad, art]);

  async function herunterladen() {
    setHerunterlaedt(true);
    try {
      const blob = await apiBlob(`/nas/roh?pfad=${encodeURIComponent(pfad)}&herunterladen=1`);
      const objektUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objektUrl;
      a.download = name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(objektUrl), 4000);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Herunterladen fehlgeschlagen.');
    } finally {
      setHerunterlaedt(false);
    }
  }

  const untertitel = ['im Sync-Ordner', groesseText(groesse), geaendert ? `geändert ${zeitText(geaendert)}` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-semibold" title={name}>
            {name}
          </p>
          <p className="truncate text-[10.5px] text-muted">{untertitel}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-muted">
          {art === 'text' ? (
            speichert ? (
              <span className="flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> speichert …
              </span>
            ) : gespeichert ? (
              <span className="hidden items-center gap-1 text-[var(--accent)] sm:flex">
                <Check className="h-3 w-3" /> gespeichert {gespeichert}
              </span>
            ) : (
              <span className="hidden sm:inline">Änderungen werden automatisch gespeichert</span>
            )
          ) : (
            <span className="hidden sm:inline">
              {art === 'pdf' ? 'PDF · Anmerkungen sichern von selbst' : art === 'bild' ? 'Bild' : art === 'audio' ? 'Audio' : art === 'video' ? 'Video' : 'Vorschau'}
            </span>
          )}
          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={() => void herunterladen()}
            disabled={herunterlaedt}
            title="Herunterladen"
          >
            {herunterlaedt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          </button>
          <button className="btn btn-ghost !px-2 !py-1" onClick={onClose} title="Datei schließen">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {fehler && <p className="meldung meldung--fehler mx-3 mt-2">{fehler}</p>}

      {art === 'text' && zustand !== 'keine' && zustand !== 'fehler' ? (
        <textarea
          className="scroll-thin min-h-0 flex-1 resize-none border-0 bg-[var(--bg)] p-6 font-mono text-[12px] leading-relaxed outline-none"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSchmutzig(true);
          }}
          placeholder={zustand === 'laedt' ? 'wird geladen …' : undefined}
          spellCheck={false}
        />
      ) : zustand === 'laedt' ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Datei wird geöffnet …
        </div>
      ) : zustand === 'bereit' && url ? (
        art === 'pdf' ? (
          <PdfViewer url={url} name={name} syncPfad={pfad} darfBearbeiten />
        ) : art === 'bild' ? (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[var(--bg-soft)] p-6">
            <img src={url} alt={name} className="max-h-full max-w-full rounded-xl" />
          </div>
        ) : art === 'audio' ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
            <audio src={url} controls className="w-full max-w-md" />
            <p className="text-[12px] text-muted">{name}</p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center bg-black p-2">
            <video src={url} controls className="max-h-full max-w-full rounded-lg" />
          </div>
        )
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <File className="h-6 w-6 text-muted" />
          <p className="text-sm font-medium">Keine Vorschau für diesen Dateityp</p>
          <p className="max-w-sm text-[12px] text-muted">
            Herunterladen und im passenden Programm öffnen — Word, Excel und PowerPoint zeigt die App
            im Sync-Ordner nicht an.
          </p>
          <button className="btn btn-primary" onClick={() => void herunterladen()} disabled={herunterlaedt}>
            <ArrowDownToLine /> Herunterladen
          </button>
        </div>
      )}
    </div>
  );
}

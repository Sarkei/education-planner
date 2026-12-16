import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Download, Loader2, Save, ShieldAlert, X } from 'lucide-react';
import { api, getToken } from '../lib/api';
import type { NodeItem } from '../lib/types';
import { DrawioEditor } from './DrawioEditor';
import { PdfViewer } from './PdfViewer';

type OfficeConfig = { documentServerUrl: string; config: Record<string, unknown> };

/** Auto-Speichern: so lange nach dem letzten Tastendruck warten. */
const SPEICHERN_NACH_TIPPEN_MS = 2_500;
/** Spätestens nach dieser Zeit sichern, auch bei Dauer-Tippen. */
const SPEICHERN_SPAETESTENS_MS = 12_000;

declare global {
  interface Window {
    DocsAPI?: { DocEditor: new (id: string, config: Record<string, unknown>) => { destroyEditor: () => void } };
  }
}

const TEXT_EXT = [
  'txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'yml', 'yaml',
  'ini', 'cfg', 'conf', 'sh', 'bat', 'ps1', 'sql', 'log', 'tex', 'srt', 'vtt',
];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif', 'tif', 'tiff'];
const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac'];
const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v', 'mkv'];
/**
 * Dateitypen, die der ONLYOFFICE-Dokumentenserver öffnen kann.
 *
 * Vorher galt „alles, was nicht Text/Bild/Ton/Video/PDF ist" als Office-Datei.
 * Damit landete auch `.drawio`, `.pem` oder `.exe` im Dokumenteneditor, der die
 * Datei nicht kennt: Der Rahmen blieb schwarz, und in der Browser-Konsole
 * standen Fremdmeldungen aus dem eingebetteten Editor. Jetzt gilt eine feste
 * Liste — was nicht darauf steht, bekommt den Hinweis „keine Vorschau".
 */
const OFFICE_EXT = [
  'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp', 'rtf', 'csv',
];

/**
 * Dokumentansicht für die rechte Spalte: PDF, Office, Text, Bild, Ton und Video.
 * Der Baum bleibt links stehen, deshalb gibt es hier keinen Zurück-Knopf.
 */
export function EditorPane({ nodeId, stand = 0, onClose, zusatz }: {
  nodeId: string;
  stand?: number;
  onClose?: () => void;
  /** Zusätzliche Knöpfe rechts in der Kopfzeile (z. B. den Assistenten). */
  zusatz?: ReactNode;
}) {
  const [node, setNode] = useState<NodeItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Auf dem Handy wird gelesen, nicht bearbeitet: Office und PDF öffnen
   * schreibgeschützt, damit unterwegs nichts versehentlich verrutscht.
   */
  const [mobil, setMobil] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  );
  const [speichert, setSpeichert] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const editorRef = useRef<{ destroyEditor: () => void } | null>(null);
  const containerId = useRef(`office-${Math.random().toString(36).slice(2)}`);
  /**
   * Eigener Halter für den Editor. ONLYOFFICE schreibt seinen Rahmen selbst in
   * diesen Knoten und entfernt ihn beim Abbau — deshalb darf React diesen Teil
   * nicht verwalten (`dangerouslySetInnerHTML` leer, damit React keine Kinder
   * erwartet). Ohne das räumt React beim Dateiwechsel einen Knoten weg, den der
   * Editor bereits entfernt hat, und die Seite wird leer.
   */
  const halterRef = useRef<HTMLDivElement | null>(null);

  // Zustand für das Auto-Speichern
  const tippTimer = useRef<number | null>(null);
  const letzteAenderung = useRef<number>(0);
  const ungesichert = useRef<boolean>(false);
  /** Letzter Textstand — für die Sicherung beim Verlassen des Tabs. */
  const textAktuell = useRef<string>('');

  const ext = node?.name.split('.').pop()?.toLowerCase() ?? '';
  const isText = TEXT_EXT.includes(ext);
  const isImage = IMAGE_EXT.includes(ext);
  const isAudio = AUDIO_EXT.includes(ext);
  const isVideo = VIDEO_EXT.includes(ext);
  const isPdf = ext === 'pdf';
  /** Diagramme (draw.io) bekommen den Zeichnungseditor statt eines Textfelds. */
  const isDrawio = ext === 'drawio' || ext === 'dio';

  useEffect(() => {
    const abfrage = window.matchMedia('(max-width: 767px)');
    const wechsel = () => setMobil(abfrage.matches);
    abfrage.addEventListener('change', wechsel);
    return () => abfrage.removeEventListener('change', wechsel);
  }, []);
  const isOffice = Boolean(node) && OFFICE_EXT.includes(ext);

  useEffect(() => {
    let cancelled = false;
    setNode(null);
    setError(null);
    setText(null);
    setPreviewUrl(null);
    void (async () => {
      try {
        const data = await api<{ node: NodeItem }>(`/nodes/${nodeId}`);
        if (!cancelled) setNode(data.node);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Datei nicht gefunden.');
      }
    })();
    return () => {
      cancelled = true;
    };
    // `stand` ändert sich, wenn der Assistent dieselbe Datei angefasst hat —
    // dann wird neu geladen, obwohl die ID gleich bleibt.
  }, [nodeId, stand]);

  // Textdateien direkt im Browser
  useEffect(() => {
    if (!node || !isText) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/search/preview/${node.id}`, {
          headers: { Authorization: `Bearer ${getToken() ?? ''}` },
        });
        const body = await res.text();
        if (!cancelled) setText(body);
      } catch {
        if (!cancelled) setText('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [node, isText]);

  // Vorschau-Link für Bilder, PDFs, Ton und Video (Token im Query, weil iframe/img keinen Header senden)
  useEffect(() => {
    if (!node || (!isImage && !isPdf && !isAudio && !isVideo)) return;
    void api<{ url: string }>(`/nodes/${node.id}/preview-token`, { method: 'POST', body: {} })
      .then((d) => setPreviewUrl(d.url))
      .catch(() => setPreviewUrl(null));
  }, [node, isImage, isPdf, isAudio, isVideo, stand]);

  // Office-Dokumente in ONLYOFFICE
  useEffect(() => {
    if (!node || !isOffice) return;
    let disposed = false;

    async function boot() {
      try {
        const data = await api<OfficeConfig>(`/nodes/${node!.id}/config`, { method: 'POST', body: { nurLesen: mobil } });
        if (disposed) return;
        if (!window.DocsAPI) {
          await new Promise<void>((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `${data.documentServerUrl}/web-apps/apps/api/documents/api.js`;
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('Dokumentenserver nicht erreichbar.'));
            document.body.appendChild(script);
          });
        }
        if (disposed || !window.DocsAPI) return;
        const config: Record<string, unknown> = {
          ...data.config,
          events: {
            // data=true bedeutet: es gibt ungesicherte Änderungen.
            // Darauf sofort reagieren und nach kurzer Pause sichern lassen.
            onDocumentStateChange: (event: { data?: boolean }) => {
              const offen = Boolean(event.data);
              setSaved(!offen);
              ungesichert.current = offen;
              letzteAenderung.current = Date.now();
              if (offen) {
                if (tippTimer.current) window.clearTimeout(tippTimer.current);
                tippTimer.current = window.setTimeout(() => {
                  if (ungesichert.current) void sichereOffice();
                }, SPEICHERN_NACH_TIPPEN_MS);
              }
            },
            onError: (event: { data?: { errorDescription?: string } }) =>
              setError(event?.data?.errorDescription ?? 'Der Editor meldet einen Fehler.'),
          },
        };
        editorRef.current = new window.DocsAPI.DocEditor(containerId.current, config);
        setSaved(true);
      } catch (e) {
        if (!disposed) setError(e instanceof Error ? e.message : 'Editor konnte nicht starten.');
      }
    }
    void boot();

    // Sicherheitsnetz: solange Änderungen offen sind, regelmäßig sichern
    const timer = window.setInterval(() => {
      if (ungesichert.current) void sichereOffice();
    }, SPEICHERN_SPAETESTENS_MS);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      if (ungesichert.current) void sichereOffice();
      /*
       * Reihenfolge ist wichtig: erst den Editor abbauen, dann den Halter leeren.
       * ONLYOFFICE hängt seinen Rahmen in diesen Knoten; baut man ihn nicht
       * selbst ab, entfernt React beim Wechsel einen Knoten, den der Editor
       * schon aus dem Baum genommen hat — „removeChild: not a child of this
       * node", und die Seite wird leer (das war der schwarze Bildschirm beim
       * Dateiwechsel).
       */
      try {
        editorRef.current?.destroyEditor();
      } catch {
        /* Editor war schon weg */
      }
      editorRef.current = null;
      const halter = halterRef.current;
      if (halter) halter.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node?.id, isOffice, mobil]);

  // Auto-Speichern für Textdateien: kurz nach dem Tippen, spätestens nach 12 s
  useEffect(() => {
    if (!node || !isText) return;
    if (tippTimer.current) window.clearTimeout(tippTimer.current);
    tippTimer.current = window.setTimeout(() => {
      if (ungesichert.current) void sichereText();
    }, SPEICHERN_NACH_TIPPEN_MS);
    return () => {
      if (tippTimer.current) window.clearTimeout(tippTimer.current);
    };
  }, [text, node, isText]);

  // Sicherheitsnetz für Text: bei Dauer-Tippen trotzdem zwischendurch sichern
  useEffect(() => {
    if (!node || !isText) return;
    const timer = window.setInterval(() => {
      if (ungesichert.current && Date.now() - letzteAenderung.current > SPEICHERN_SPAETESTENS_MS) {
        void sichereText();
      }
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [node, isText]);

  // Beim Schließen des Tabs noch sichern (keepalive überlebt das Entladen)
  useEffect(() => {
    function beimVerlassen() {
      if (!node || !ungesichert.current || !isText) return;
      const token = getToken();
      if (!token) return;
      void fetch(`/api/uploads/text/${node.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: textAktuell.current }),
        keepalive: true,
      });
    }
    window.addEventListener('beforeunload', beimVerlassen);
    return () => window.removeEventListener('beforeunload', beimVerlassen);
  }, [node, isText]);

  /** Textdatei sichern, ohne die Oberfläche zu blockieren (für das Auto-Speichern). */
  async function sichereText() {
    if (!node || !ungesichert.current) return;
    setSpeichert(true);
    try {
      await api(`/uploads/text/${node.id}`, { method: 'PUT', body: { content: textAktuell.current } });
      ungesichert.current = false;
      setSaved(true);
    } catch {
      /* beim nächsten Versuch erneut */
    } finally {
      setSpeichert(false);
    }
  }

  /** Office-Datei über den Dokumentenserver sichern lassen. */
  async function sichereOffice() {
    if (!node) return;
    try {
      await api(`/office/${node.id}/forcesave`, { method: 'POST', body: {} });
      ungesichert.current = false;
    } catch {
      /* beim nächsten Versuch erneut */
    }
  }

  async function saveText() {
    if (!node || text === null) return;
    setBusy(true);
    try {
      await api(`/uploads/text/${node.id}`, { method: 'PUT', body: { content: text } });
      ungesichert.current = false;
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Speichern fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!node) return;
    const token = getToken();
    const res = await fetch(`/api/nodes/${node.id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setError('Download fehlgeschlagen.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = node.name;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <ShieldAlert className="h-6 w-6 text-[var(--danger)]" />
        <p className="text-sm font-medium text-[var(--danger)]">{error}</p>
        <p className="max-w-sm text-[12px] text-muted">Wähle links eine andere Datei.</p>
      </div>
    );
  }

  if (!node) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Datei wird geöffnet …
      </div>
    );
  }

  const canEdit = node.permission !== 'view';
  /*
   * Office bleibt am Handy nur lesend (ONLYOFFICE braucht dort zu viel Platz),
   * PDF-Anmerkungen dagegen gehen auch am Finger: Text tippen, mit dem Stift
   * schreiben, markieren. Deshalb entscheidet dort allein das Schreibrecht.
   */
  const darfBearbeiten = canEdit;

  return (
    <div className="flex h-full min-w-0 flex-col">
      {/*
       * Eine einzige Kopfzeile über dem Dokument: Name, Zustand, Herunterladen,
       * Schließen. Vorher stand der Dateiname zusätzlich in der Leiste darüber
       * — zusammen mit „Dateien"/„Ordner"-Knöpfen sah das nach zwei Leisten aus.
       */}
      <header className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-semibold" title={node.name}>
            {node.name}
          </p>
          <p className="truncate text-[10.5px] text-muted">
            {canEdit && (!mobil || isText || isPdf || isDrawio) ? 'bearbeitbar' : 'nur ansehen'} · Version {node.version}
            {node.permission !== 'owner' ? ' · geteilt' : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-muted">
          {isText ? (
            <>
              {speichert ? (
                <span className="flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" /> speichert …
                </span>
              ) : saved ? (
                <span className="hidden items-center gap-1 text-[var(--accent)] sm:flex">
                  <Check className="h-3 w-3" /> gespeichert
                </span>
              ) : (
                <span className="hidden sm:inline">Änderungen offen</span>
              )}
              <button
                className="btn btn-ghost !px-2 !py-1"
                onClick={() => void saveText()}
                disabled={busy || !canEdit}
                title="Jetzt speichern"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              </button>
            </>
          ) : isOffice ? (
            <span className="hidden sm:inline">{saved ? 'alle Änderungen gesichert' : 'wird gespeichert …'}</span>
          ) : (
            <span className="hidden sm:inline">
              {isPdf
                ? 'PDF-Ansicht'
                : isDrawio
                  ? 'Diagramm'
                  : isImage
                    ? 'Bild'
                    : isAudio
                      ? 'Audio'
                      : isVideo
                        ? 'Video'
                        : 'Vorschau'}
            </span>
          )}
          {zusatz}
          <button className="btn btn-ghost !px-2 !py-1" onClick={() => void download()} title="Herunterladen">
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={onClose}
            title="Dokument schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {isText ? (
        <textarea
          className="scroll-thin min-h-0 flex-1 resize-none border-0 bg-[var(--bg)] p-6 font-mono text-[12px] leading-relaxed outline-none"
          value={text ?? ''}
          readOnly={!canEdit}
          onChange={(e) => {
            setText(e.target.value);
            textAktuell.current = e.target.value;
            ungesichert.current = true;
            letzteAenderung.current = Date.now();
            setSaved(false);
          }}
          onBlur={() => {
            if (ungesichert.current) void sichereText();
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
              e.preventDefault();
              void saveText();
            }
          }}
        />
      ) : isImage ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[var(--bg-soft)] p-6">
          {previewUrl ? (
            <img src={previewUrl} alt={node.name} className="max-h-full max-w-full rounded-xl" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-muted" />
          )}
        </div>
      ) : isPdf ? (
        previewUrl ? (
          <PdfViewer url={previewUrl} name={node.name} nodeId={node.id} darfBearbeiten={darfBearbeiten} />
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted" />
          </div>
        )
      ) : isDrawio ? (
        <DrawioEditor nodeId={node.id} name={node.name} darfBearbeiten={canEdit} onClose={onClose} />
      ) : isAudio ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
          {previewUrl ? (
            <audio src={previewUrl} controls className="w-full max-w-md" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-muted" />
          )}
          <p className="text-[12px] text-muted">{node.name}</p>
        </div>
      ) : isVideo ? (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-black p-2">
          {previewUrl ? (
            <video src={previewUrl} controls className="max-h-full max-w-full rounded-lg" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-muted" />
          )}
        </div>
      ) : isOffice ? (
        /*
         * Zwei Etagen: der äußere Knoten gehört React, der innere dem Editor.
         * ONLYOFFICE bekommt die ID des inneren und verwaltet dessen Kinder
         * selbst; React fasst sie nicht an. `dangerouslySetInnerHTML={{ __html: '' }}`
         * sagt React ausdrücklich, dass der Inhalt nicht von ihm stammt —
         * ohne diesen Hinweis vergleicht React beim Aufräumen einen Baum, den
         * der Editor längst verändert hat („removeChild: not a child").
         */
        <div className="flex min-h-0 flex-1 flex-col">
          <div ref={halterRef} id={containerId.current} className="min-h-0 flex-1" dangerouslySetInnerHTML={{ __html: '' }} />
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <ShieldAlert className="h-6 w-6 text-muted" />
          <p className="text-sm font-medium">Für diesen Dateityp gibt es keine Vorschau</p>
          <p className="max-w-sm text-[12px] text-muted">{node.name} lässt sich herunterladen und auf dem Rechner öffnen.</p>
        </div>
      )}
    </div>
  );
}

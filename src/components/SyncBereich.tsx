import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronRight,
  CornerLeftUp,
  File,
  FileImage,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, apiBlob } from '../lib/api';
import { auftragsKennung, type NasEintrag } from '../lib/nas';
import { Modal } from './Modal';
import { ContextMenu, type MenuEntry } from './ContextMenu';

const CHUNK = 8 * 1024 * 1024;
/** Ab dieser Größe keine Vorschau mehr laden — der Browser würde daran ersticken. */
const VORSCHAU_GRENZE = 80 * 1024 * 1024;

type Eintrag = NasEintrag;

type Props = {
  pfad: string;
  onPfad: (pfad: string) => void;
  /** Datei, die aus dem Dateibaum heraus sofort geöffnet werden soll. */
  startDatei?: NasEintrag | null;
  /** Eigene Pfadleiste über der Liste; im Dateibaum führt der Baum darüber. */
  pfadleiste?: boolean;
};

function groesseText(bytes: number): string {
  if (!bytes) return '0 KB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace('.', ',')} GB`;
  if (mb >= 1) return `${mb.toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function datumText(iso: string): string {
  return new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function uhrText(iso: string): string {
  return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function Symbol({ art, ordner }: { art: string; ordner?: boolean }) {
  if (ordner) return <Folder className="h-4 w-4 shrink-0 text-[var(--accent)]" />;
  if (art === 'bild') return <FileImage className="h-4 w-4 shrink-0 text-muted" />;
  if (art === 'text') return <FileText className="h-4 w-4 shrink-0 text-muted" />;
  return <File className="h-4 w-4 shrink-0 text-muted" />;
}

/**
 * Der Sync-Ordner des NAS-Administrators, wie er auf dem NAS liegt.
 *
 * Keine Kopie in der App-Ablage: die Dateien sind die Originale, die Syncthing
 * mit Laptop und Handy teilt. Was hier geändert wird, steht sofort überall —
 * und was auf einem Gerät passiert, ist hier zu sehen.
 *
 * Der Bereich hängt im Dateibaum der Dateien-Seite; den Pfad führt die Seite.
 */
export function SyncBereich({ pfad, onPfad, startDatei = null, pfadleiste = true }: Props) {
  const [eintraege, setEintraege] = useState<Eintrag[]>([]);
  const [laden, setLaden] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);

  const [offen, setOffen] = useState<Eintrag | null>(null);
  const [text, setText] = useState('');
  const [schmutzig, setSchmutzig] = useState(false);
  const [speichert, setSpeichert] = useState(false);
  const [gespeichert, setGespeichert] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [vorschau, setVorschau] = useState<'laedt' | 'bereit' | 'keine' | 'fehler'>('laedt');

  const [uploads, setUploads] = useState<Array<{ name: string; prozent: number }>>([]);
  const [ziehen, setZiehen] = useState<Eintrag | null>(null);
  const [ueberOrdner, setUeberOrdner] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; eintrag: Eintrag | null } | null>(null);
  const [dialog, setDialog] = useState<
    | { art: 'ordner' | 'umbenennen' | 'loeschen'; eintrag?: Eintrag }
    | null
  >(null);
  const [dialogWert, setDialogWert] = useState('');
  const feldRef = useRef<HTMLInputElement | null>(null);

  const ladenListe = useCallback(async (ziel: string) => {
    setLaden(true);
    try {
      const daten = await api<{ pfad: string; eintraege: Eintrag[] }>(
        `/nas/liste?pfad=${encodeURIComponent(ziel)}`,
      );
      setEintraege(daten.eintraege);
      setFehler(null);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Der Sync-Ordner ließ sich nicht lesen.');
      setEintraege([]);
    } finally {
      setLaden(false);
    }
  }, []);

  useEffect(() => {
    void ladenListe(pfad);
  }, [pfad, ladenListe]);

  // Datei, die im Baum angeklickt wurde, direkt zeigen.
  useEffect(() => {
    if (startDatei) setOffen(startDatei);
  }, [startDatei]);

  // Vorschau laden, sobald eine Datei geöffnet wird.
  useEffect(() => {
    if (!offen || offen.typ !== 'datei') return;
    let abgebrochen = false;
    let objektUrl: string | null = null;
    setVorschau('laedt');
    setText('');
    setUrl(null);
    setGespeichert(null);
    setSchmutzig(false);

    const datei = offen;
    (async () => {
      try {
        if (datei.art === 'text' && datei.groesse <= 10 * 1024 * 1024) {
          const daten = await api<{ text: string }>(`/nas/text?pfad=${encodeURIComponent(datei.pfad)}`);
          if (abgebrochen) return;
          setText(daten.text);
          setVorschau('bereit');
          return;
        }
        if (['pdf', 'bild', 'audio', 'video'].includes(datei.art) && datei.groesse <= VORSCHAU_GRENZE) {
          const blob = await apiBlob(`/nas/roh?pfad=${encodeURIComponent(datei.pfad)}`);
          if (abgebrochen) return;
          objektUrl = URL.createObjectURL(blob);
          setUrl(objektUrl);
          setVorschau('bereit');
          return;
        }
        setVorschau('keine');
      } catch (e) {
        if (abgebrochen) return;
        setVorschau('fehler');
        setFehler(e instanceof Error ? e.message : 'Vorschau nicht möglich.');
      }
    })();

    return () => {
      abgebrochen = true;
      if (objektUrl) URL.revokeObjectURL(objektUrl);
    };
  }, [offen]);

  // Automatisch speichern — wie im übrigen Planner, kein Speichern-Knopf.
  useEffect(() => {
    if (!schmutzig || !offen || offen.art !== 'text') return;
    const datei = offen;
    const lauf = window.setTimeout(async () => {
      setSpeichert(true);
      try {
        await api(`/nas/text?pfad=${encodeURIComponent(datei.pfad)}`, {
          method: 'PUT',
          raw: new Blob([text], { type: 'text/plain' }),
          contentType: 'text/plain; charset=utf-8',
        });
        setGespeichert(new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }));
        setFehler(null);
      } catch (e) {
        setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen.');
      } finally {
        setSpeichert(false);
        setSchmutzig(false);
      }
    }, 900);
    return () => window.clearTimeout(lauf);
  }, [text, schmutzig, offen]);

  useEffect(() => {
    if (!hinweis) return;
    const lauf = window.setTimeout(() => setHinweis(null), 3200);
    return () => window.clearTimeout(lauf);
  }, [hinweis]);

  const teile = useMemo(() => (pfad ? pfad.split('/') : []), [pfad]);

  function oeffnen(eintrag: Eintrag): void {
    if (eintrag.typ === 'ordner') {
      onPfad(eintrag.pfad);
      setOffen(null);
      return;
    }
    setOffen(eintrag);
  }

  async function hochladen(dateien: File[], zielOrdner: string): Promise<void> {
    for (const datei of dateien) {
      setUploads((alt) => [...alt, { name: datei.name, prozent: 0 }]);
      const auftrag = auftragsKennung();
      const stuecke = Math.max(1, Math.ceil(datei.size / CHUNK));
      try {
        for (let i = 0; i < stuecke; i += 1) {
          const stueck = datei.slice(i * CHUNK, Math.min(datei.size, (i + 1) * CHUNK));
          const frage = new URLSearchParams({
            pfad: zielOrdner,
            name: datei.name,
            auftrag,
            teil: String(i),
            teile: String(stuecke),
            groesse: String(datei.size),
          });
          await api(`/nas/upload?${frage.toString()}`, {
            method: 'POST',
            raw: stueck,
            contentType: 'application/octet-stream',
          });
          setUploads((alt) =>
            alt.map((u) =>
              u.name === datei.name ? { ...u, prozent: Math.round(((i + 1) / stuecke) * 100) } : u,
            ),
          );
        }
        setHinweis(`${datei.name} liegt in ${zielOrdner ? zielOrdner.split('/').pop() : 'Sync'}.`);
      } catch (e) {
        setFehler(e instanceof Error ? `${datei.name}: ${e.message}` : 'Upload fehlgeschlagen.');
      }
    }
    window.setTimeout(() => setUploads([]), 1200);
    await ladenListe(pfad);
  }

  async function herunterladen(eintrag: Eintrag): Promise<void> {
    try {
      const blob = await apiBlob(
        `/nas/roh?pfad=${encodeURIComponent(eintrag.pfad)}&herunterladen=1`,
      );
      const objektUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objektUrl;
      a.download = eintrag.name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(objektUrl), 4000);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Herunterladen fehlgeschlagen.');
    }
  }

  async function verschieben(eintrag: Eintrag, zielOrdner: string): Promise<void> {
    const ziel = zielOrdner ? `${zielOrdner}/${eintrag.name}` : eintrag.name;
    if (ziel === eintrag.pfad) return;
    try {
      await api('/nas/verschieben', { body: { von: eintrag.pfad, nach: ziel } });
      setHinweis(`${eintrag.name} verschoben.`);
      await ladenListe(pfad);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Verschieben fehlgeschlagen.');
    }
  }

  async function ordnerAnlegen(): Promise<void> {
    const name = dialogWert.trim();
    if (!name) return;
    try {
      await api('/nas/ordner', { body: { pfad: pfad ? `${pfad}/${name}` : name } });
      setDialog(null);
      setDialogWert('');
      await ladenListe(pfad);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Ordner ließ sich nicht anlegen.');
    }
  }

  async function umbenennen(): Promise<void> {
    const eintrag = dialog?.eintrag;
    const neu = dialogWert.trim();
    if (!eintrag || !neu || neu === eintrag.name) {
      setDialog(null);
      return;
    }
    const eltern = eintrag.pfad.includes('/')
      ? eintrag.pfad.slice(0, eintrag.pfad.lastIndexOf('/'))
      : '';
    try {
      await api('/nas/verschieben', {
        body: { von: eintrag.pfad, nach: eltern ? `${eltern}/${neu}` : neu },
      });
      setDialog(null);
      await ladenListe(pfad);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Umbenennen fehlgeschlagen.');
    }
  }

  async function loeschen(eintrag: Eintrag): Promise<void> {
    try {
      await api(`/nas/datei?pfad=${encodeURIComponent(eintrag.pfad)}`, { method: 'DELETE' });
      setDialog(null);
      if (offen?.pfad === eintrag.pfad) setOffen(null);
      setHinweis(`${eintrag.name} liegt im NAS-Papierkorb.`);
      await ladenListe(pfad);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Löschen fehlgeschlagen.');
    }
  }

  function menuEintraege(eintrag: Eintrag): MenuEntry[] {
    const liste: MenuEntry[] = [];
    if (eintrag.typ === 'datei') {
      liste.push({ kind: 'item', label: 'Öffnen', icon: <FileText />, onClick: () => oeffnen(eintrag) });
      liste.push({
        kind: 'item',
        label: 'Herunterladen',
        icon: <ArrowDownToLine />,
        onClick: () => void herunterladen(eintrag),
      });
    } else {
      liste.push({ kind: 'item', label: 'Öffnen', icon: <Folder />, onClick: () => oeffnen(eintrag) });
      liste.push({
        kind: 'item',
        label: 'Dateien hier ablegen',
        icon: <Upload />,
        onClick: () => {
          onPfad(eintrag.pfad);
          window.setTimeout(() => feldRef.current?.click(), 120);
        },
      });
    }
    liste.push({ kind: 'separator' });
    liste.push({
      kind: 'item',
      label: 'Umbenennen',
      icon: <Pencil />,
      onClick: () => {
        setDialog({ art: 'umbenennen', eintrag });
        setDialogWert(eintrag.name);
      },
    });
    if (eintrag.typ === 'datei') {
      liste.push({
        kind: 'item',
        label: 'In den NAS-Papierkorb',
        icon: <Trash2 />,
        danger: true,
        onClick: () => setDialog({ art: 'loeschen', eintrag }),
      });
    } else {
      liste.push({
        kind: 'item',
        label: 'Ordner löschen',
        icon: <Trash2 />,
        danger: true,
        onClick: () => setDialog({ art: 'loeschen', eintrag }),
      });
    }
    return liste;
  }

  return (
    <>
      {/* Aktionen über der Liste; im Dateibaum sitzt darüber die Pfadleiste der Seite. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost" onClick={() => void ladenListe(pfad)} title="Neu laden">
          <RefreshCw /> Laden
        </button>
        <button
          className="btn btn-ghost"
          onClick={() => {
            setDialog({ art: 'ordner' });
            setDialogWert('');
          }}
        >
          <FolderPlus /> Ordner
        </button>
        <button className="btn btn-primary" onClick={() => feldRef.current?.click()}>
          <Upload /> Hochladen
        </button>
        {teile.length > 0 && (
          <button className="btn btn-ghost" onClick={() => onPfad(teile.slice(0, -1).join('/'))}>
            <CornerLeftUp /> Eine Ebene hoch
          </button>
        )}
      </div>

      {pfadleiste && (
        <div className="pfad" aria-label="Pfad">
          <button
            type="button"
            className="pfad__teil"
            onClick={() => onPfad('')}
            aria-current={teile.length === 0 ? 'page' : undefined}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <HardDrive className="h-3.5 w-3.5" /> Sync
            </span>
          </button>
          {teile.map((teil, index) => {
            const ziel = teile.slice(0, index + 1).join('/');
            const aktuell = index === teile.length - 1;
            return (
              <span key={ziel} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <ChevronRight className="pfad__trenner h-3 w-3" />
                <button
                  type="button"
                  className="pfad__teil"
                  aria-current={aktuell ? 'page' : undefined}
                  onClick={() => onPfad(ziel)}
                >
                  {teil}
                </button>
              </span>
            );
          })}
        </div>
      )}

      {fehler && <p className="meldung meldung--fehler">{fehler}</p>}
        {hinweis && <p className="meldung meldung--ok">{hinweis}</p>}

        {uploads.length > 0 && (
          <div className="card karte--pad">
            {uploads.map((u) => (
              <div key={u.name} className="list__neben">
                {u.name} · {u.prozent} %
              </div>
            ))}
          </div>
        )}

        {laden ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skelett" style={{ height: 48 }} />
            ))}
          </div>
        ) : eintraege.length === 0 ? (
          <div
            className="leer"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              if (e.dataTransfer.files?.length) {
                e.preventDefault();
                void hochladen(Array.from(e.dataTransfer.files), pfad);
              }
            }}
          >
            <div className="leer__icon" aria-hidden="true">
              <HardDrive />
            </div>
            <div className="leer__titel">Dieser Ordner ist leer</div>
            <p className="leer__satz">Dateien hier ablegen oder über „Hochladen“ auswählen.</p>
          </div>
        ) : (
          <div
            className="space-y-1.5"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault();
            }}
            onDrop={(e) => {
              if (e.dataTransfer.files?.length) {
                e.preventDefault();
                void hochladen(Array.from(e.dataTransfer.files), pfad);
                return;
              }
              if (ziehen) {
                void verschieben(ziehen, pfad);
                setZiehen(null);
              }
            }}
          >
            {eintraege.map((eintrag) => (
              <div
                key={eintrag.pfad}
                draggable
                onDragStart={() => setZiehen(eintrag)}
                onDragEnd={() => {
                  setZiehen(null);
                  setUeberOrdner(null);
                }}
                onDragOver={(e) => {
                  if (eintrag.typ !== 'ordner' || !ziehen || ziehen.pfad === eintrag.pfad) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setUeberOrdner(eintrag.pfad);
                }}
                onDragLeave={() => setUeberOrdner((alt) => (alt === eintrag.pfad ? null : alt))}
                onDrop={(e) => {
                  if (eintrag.typ !== 'ordner' || !ziehen) return;
                  e.preventDefault();
                  e.stopPropagation();
                  void verschieben(ziehen, eintrag.pfad);
                  setZiehen(null);
                  setUeberOrdner(null);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, eintrag });
                }}
                style={
                  ueberOrdner === eintrag.pfad
                    ? { outline: '2px dashed var(--accent)', borderRadius: 8 }
                    : undefined
                }
                className="row-item"
              >
                <button
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => oeffnen(eintrag)}
                  title={eintrag.typ === 'ordner' ? 'Ordner öffnen' : 'Datei öffnen'}
                >
                  <Symbol art={eintrag.art} ordner={eintrag.typ === 'ordner'} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px]">{eintrag.name}</span>
                    <span className="block text-[10.5px] text-muted">
                      {eintrag.typ === 'ordner'
                        ? 'Ordner'
                        : `${groesseText(eintrag.groesse)} · ${datumText(eintrag.geaendert)}`}
                    </span>
                  </span>
                </button>
                {eintrag.typ === 'datei' && (
                  <button
                    className="btn btn-ghost !px-1.5 !py-1.5"
                    onClick={() => void herunterladen(eintrag)}
                    title="Herunterladen"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  className="btn btn-ghost !px-1.5 !py-1.5"
                  onClick={() => setDialog({ art: 'loeschen', eintrag })}
                  title="In den NAS-Papierkorb"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

      <input
        ref={feldRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void hochladen(Array.from(e.target.files), pfad);
          e.target.value = '';
        }}
      />

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          entries={menu.eintrag ? menuEintraege(menu.eintrag) : []}
          onClose={() => setMenu(null)}
        />
      )}

      {offen && (
        <Modal
          title={offen.name}
          subtitle={`${groesseText(offen.groesse)} · geändert ${datumText(offen.geaendert)} ${uhrText(offen.geaendert)}`}
          onClose={() => {
            setOffen(null);
            setSchmutzig(false);
          }}
          wide
        >
          {offen.art === 'text' ? (
            <>
              <textarea
                className="input"
                style={{
                  width: '100%',
                  minHeight: '55vh',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: 13,
                  lineHeight: 1.5,
                  resize: 'vertical',
                }}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setSchmutzig(true);
                }}
                spellCheck={false}
              />
              <p className="hilfe">
                {speichert
                  ? 'Speichert …'
                  : gespeichert
                    ? `Gespeichert um ${gespeichert}`
                    : 'Änderungen werden automatisch gespeichert.'}
              </p>
            </>
          ) : vorschau === 'laedt' ? (
            <p className="hilfe">Vorschau lädt …</p>
          ) : vorschau === 'bereit' && url ? (
            offen.art === 'pdf' ? (
              <iframe src={url} title={offen.name} style={{ width: '100%', height: '72vh', border: 0 }} />
            ) : offen.art === 'bild' ? (
              <img src={url} alt={offen.name} style={{ maxWidth: '100%', maxHeight: '72vh', display: 'block', margin: '0 auto' }} />
            ) : offen.art === 'audio' ? (
              <audio src={url} controls style={{ width: '100%' }} />
            ) : (
              <video src={url} controls style={{ width: '100%', maxHeight: '72vh' }} />
            )
          ) : (
            <div className="leer">
              <div className="leer__icon" aria-hidden="true">
                <File />
              </div>
              <div className="leer__titel">Keine Vorschau für diesen Dateityp</div>
              <p className="leer__satz">Herunterladen und im passenden Programm öffnen.</p>
              <button className="btn btn-primary" onClick={() => void herunterladen(offen)}>
                <ArrowDownToLine /> Herunterladen
              </button>
            </div>
          )}
        </Modal>
      )}

      {dialog?.art === 'ordner' && (
        <Modal title="Neuer Ordner" subtitle="Im aktuellen Ordner" onClose={() => setDialog(null)}>
          <label className="label" htmlFor="nas-ordnername">
            Name
          </label>
          <input
            id="nas-ordnername"
            className="input"
            value={dialogWert}
            autoFocus
            onChange={(e) => setDialogWert(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void ordnerAnlegen();
            }}
          />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="btn btn-ghost" onClick={() => setDialog(null)}>
              <X /> Abbrechen
            </button>
            <button className="btn btn-primary" onClick={() => void ordnerAnlegen()} disabled={!dialogWert.trim()}>
              Anlegen
            </button>
          </div>
        </Modal>
      )}

      {dialog?.art === 'umbenennen' && dialog.eintrag && (
        <Modal title="Umbenennen" subtitle={dialog.eintrag.pfad} onClose={() => setDialog(null)}>
          <label className="label" htmlFor="nas-neuername">
            Neuer Name
          </label>
          <input
            id="nas-neuername"
            className="input"
            value={dialogWert}
            autoFocus
            onChange={(e) => setDialogWert(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void umbenennen();
            }}
          />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="btn btn-ghost" onClick={() => setDialog(null)}>
              <X /> Abbrechen
            </button>
            <button className="btn btn-primary" onClick={() => void umbenennen()} disabled={!dialogWert.trim()}>
              Speichern
            </button>
          </div>
        </Modal>
      )}

      {dialog?.art === 'loeschen' && dialog.eintrag && (
        <Modal
          title="In den NAS-Papierkorb"
          subtitle={dialog.eintrag.pfad}
          onClose={() => setDialog(null)}
        >
          <p className="seite__satz">
            {dialog.eintrag.typ === 'ordner'
              ? 'Der Ordner mit allem darin verschwindet aus dem Sync und liegt danach auf dem NAS im Papierkorb.'
              : 'Die Datei verschwindet aus dem Sync und liegt danach auf dem NAS im Papierkorb.'}{' '}
            Auf Laptop und Handy wird sie ebenfalls entfernt.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost" onClick={() => setDialog(null)}>
              Abbrechen
            </button>
            <button className="btn btn-danger" onClick={() => void loeschen(dialog.eintrag!)}>
              <Trash2 /> Löschen
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/**
 * Ordner hochladen — zwei Wege in einem Dialog.
 *
 * 1. **Vom Rechner**: `webkitdirectory`, läuft über den normalen Chunk-Upload.
 *    Der Fortschritt zählt Dateien und Bytes über alle Dateien zusammen.
 * 2. **Aus Google Drive**: der Server liest den Ordner direkt (hunderte
 *    Dateien gehen sonst durch den Tunnel). Der Dialog fragt den Stand im
 *    Sekundentakt ab.
 *
 * Beide Wege zeigen denselben Fortschrittsbalken — Tim will sehen, was
 * durchläuft und wie weit es ist.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, CloudUpload, FolderUp, HardDrive, Loader2, TriangleAlert, X } from 'lucide-react';
import { api } from '../lib/api';

type Phase = 'auswahl' | 'laeuft' | 'fertig' | 'fehler';

type Stand = {
  ordner: number;
  dateien: number;
  gesamtDateien: number;
  uebersprungen: number;
  bytes: number;
  fehler: number;
  aktuell: string;
  meldung?: string;
};

function groesse(bytes: number): string {
  if (!bytes) return '0 B';
  const e = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(e.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${e[i]}`;
}

export function OrdnerUpload({
  parentId,
  parentName,
  onClose,
  onFertig,
}: {
  parentId: string | null;
  parentName: string;
  onClose: () => void;
  onFertig: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('auswahl');
  const [weg, setWeg] = useState<'rechner' | 'drive'>('rechner');
  const [stand, setStand] = useState<Stand>({
    ordner: 0,
    dateien: 0,
    gesamtDateien: 0,
    uebersprungen: 0,
    bytes: 0,
    fehler: 0,
    aktuell: '',
  });
  const [fehler, setFehler] = useState<string | null>(null);
  const [quellen, setQuellen] = useState<Array<{ id: string; name: string }>>([]);
  const [quelleLaden, setQuelleLaden] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<string>('');
  const ordnerFeld = useRef<HTMLInputElement | null>(null);
  const abbruch = useRef(false);
  /** ID des laufenden Drive-Imports — der Beobachter unten liest sie. */
  const laufIdRef = useRef<string | null>(null);

  /** Lauf im Hintergrund beobachten (Drive-Import). */
  useEffect(() => {
    if (phase !== 'laeuft' || weg !== 'drive') return;
    let laufId: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const hol = async () => {
      // Lauf-ID steht in der Ref-freien Variablen unten — siehe start()
      if (!laufId) return;
      try {
        const s = await api<Stand & { status: string; id: string; sekunden: number }>(
          `/drive-import/lauf/${laufId}`,
        );
        setStand({
          ordner: s.ordner,
          dateien: s.dateien,
          gesamtDateien: s.gesamtDateien,
          uebersprungen: s.uebersprungen,
          bytes: s.bytes,
          fehler: s.fehler,
          aktuell: s.aktuell,
          meldung: s.meldung,
        });
        if (s.status === 'fertig') {
          setPhase('fertig');
          onFertig();
          return;
        }
        if (s.status === 'fehler') {
          setFehler(s.meldung || 'Der Import ist abgebrochen.');
          setPhase('fehler');
          return;
        }
      } catch (e) {
        setFehler(e instanceof Error ? e.message : 'Fortschritt nicht abrufbar.');
        setPhase('fehler');
        return;
      }
      timer = setTimeout(() => void hol(), 1200);
    };

    // Der Start setzt die ID in `laufIdRef`; hier wird sie gelesen.
    laufId = laufIdRef.current;
    void hol();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [phase, weg, onFertig]);

  /** Quellen für den Drive-Weg holen, sobald der Tab gewählt ist. */
  useEffect(() => {
    if (weg !== 'drive' || quellen.length || quelleLaden) return;
    setQuelleLaden(true);
    api<{ ordner: Array<{ id: string; name: string }> }>('/drive-import/quellen')
      .then((r) => setQuellen(r.ordner ?? []))
      .catch((e) => setFehler(e instanceof Error ? e.message : 'Drive nicht erreichbar.'))
      .finally(() => setQuelleLaden(false));
  }, [weg, quellen.length, quelleLaden]);

  /** Ordner vom Rechner: alle Dateien einzeln, Fortschritt über die Gesamtzahl. */
  async function vomRechner(files: File[]) {
    const gesamt = files.length;
    const gesamtBytes = files.reduce((a, f) => a + f.size, 0);
    setStand((s) => ({ ...s, gesamtDateien: gesamt, aktuell: '' }));
    setPhase('laeuft');

    const CHUNK = 8 * 1024 * 1024;
    let dateienFertig = 0;
    let bytesFertig = 0;

    for (const datei of files) {
      if (abbruch.current) break;
      setStand((s) => ({ ...s, aktuell: datei.name }));
      try {
        const init = await api<{ uploadId: string }>('/uploads/init', {
          body: { parentId, name: datei.name, size: datei.size, mime: datei.type || undefined },
        });
        const teile = Math.max(1, Math.ceil(datei.size / CHUNK));
        for (let i = 0; i < teile; i++) {
          if (abbruch.current) break;
          const stueck = datei.slice(i * CHUNK, Math.min(datei.size, (i + 1) * CHUNK));
          await api(`/uploads/${init.uploadId}/${i}`, { method: 'PUT', raw: await stueck.arrayBuffer() });
          setStand((s) => ({
            ...s,
            bytes: bytesFertig + Math.min(datei.size, (i + 1) * CHUNK),
          }));
        }
        await api(`/uploads/${init.uploadId}/complete`, { method: 'POST', body: {} });
        dateienFertig += 1;
        bytesFertig += datei.size;
        setStand((s) => ({ ...s, dateien: dateienFertig, bytes: bytesFertig }));
      } catch (e) {
        setStand((s) => ({ ...s, fehler: s.fehler + 1 }));
        console.warn('[ordner-upload]', datei.name, e);
      }
    }
    setStand((s) => ({ ...s, gesamtDateien: gesamt, bytes: bytesFertig }));
    setPhase(abbruch.current ? 'fehler' : 'fertig');
    if (abbruch.current) setFehler('Abgebrochen — bereits übertragene Dateien bleiben erhalten.');
    onFertig();
  }

  /** Ordner aus Drive: Server liest, wir schauen zu. */
  async function ausDrive() {
    const quelle = quellen.find((q) => q.id === gewaehlt);
    if (!quelle) {
      setFehler('Bitte einen Ordner auswählen.');
      return;
    }
    setFehler(null);
    setPhase('laeuft');
    setStand((s) => ({ ...s, gesamtDateien: 0, aktuell: 'Startet …' }));
    try {
      const r = await api<{ laufId: string }>('/drive-import/start', {
        body: { parentId, driveOrdnerId: quelle.id, name: quelle.name },
      });
      laufIdRef.current = r.laufId;
      setStand((s) => ({ ...s, aktuell: 'Zähle Ordner und Dateien …' }));
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Der Import ließ sich nicht starten.');
      setPhase('fehler');
    }
  }

  /** Fortschritt in Prozent — bei Drive über die Dateizahl, sonst über Bytes. */
  const prozent = useMemo(() => {
    if (phase === 'fertig') return 100;
    if (weg === 'drive') {
      if (!stand.gesamtDateien) return 4;
      return Math.min(99, Math.round((stand.dateien / stand.gesamtDateien) * 100));
    }
    return Math.min(99, Math.round((stand.dateien / Math.max(1, stand.gesamtDateien)) * 100));
  }, [phase, weg, stand]);

  const inhalt = (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-6"
      onClick={phase === 'laeuft' ? undefined : onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Ordner hochladen"
    >
      <div
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--line)] bg-[var(--bg)] sm:max-w-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div>
            <p className="eyebrow">Hochladen</p>
            <p className="serif text-lg leading-tight">Ordner nach {parentName}</p>
          </div>
          <button
            className="btn btn-ghost !px-2 !py-1"
            onClick={onClose}
            aria-label="Schließen"
            disabled={phase === 'laeuft'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {phase === 'auswahl' && (
            <>
              <div className="flex gap-1 rounded-xl bg-[var(--accent-soft)] p-1 text-xs font-semibold">
                <button
                  className={`flex-1 rounded-lg px-2 py-1.5 transition ${weg === 'rechner' ? 'bg-[var(--surface)] shadow-sm' : 'text-muted'}`}
                  onClick={() => setWeg('rechner')}
                >
                  <HardDrive className="mr-1 inline h-3.5 w-3.5" /> Vom Rechner
                </button>
                <button
                  className={`flex-1 rounded-lg px-2 py-1.5 transition ${weg === 'drive' ? 'bg-[var(--surface)] shadow-sm' : 'text-muted'}`}
                  onClick={() => setWeg('drive')}
                >
                  <CloudUpload className="mr-1 inline h-3.5 w-3.5" /> Aus Google Drive
                </button>
              </div>

              {weg === 'rechner' ? (
                <div className="space-y-3">
                  <p className="text-[12px] text-muted">
                    Ein ganzer Ordner mit allen Unterordnern. Große Dateien gehen in Teilen durch —
                    du kannst den Dialog offen lassen, der Fortschritt läuft hier.
                  </p>
                  <button className="btn btn-primary w-full" onClick={() => ordnerFeld.current?.click()}>
                    <FolderUp className="h-4 w-4" /> Ordner auswählen
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-[12px] text-muted">
                    Der Server liest den Ordner direkt aus Drive — nichts läuft durch deinen Browser.
                    Vorhandene Dateien werden nicht überschrieben.
                  </p>
                  {quelleLaden && (
                    <p className="flex items-center gap-2 text-xs text-muted">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Drive-Ordner werden geladen …
                    </p>
                  )}
                  {!quelleLaden && quellen.length === 0 && !fehler && (
                    <p className="rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-[11.5px] text-muted">
                      Keine Ordner gefunden. Der Drive-Zugang liegt auf dem Server als Token — ohne ihn
                      funktioniert nur der Weg über den Rechner.
                    </p>
                  )}
                  {quellen.length > 0 && (
                    <>
                      <label className="label" htmlFor="drive-quelle">Ordner</label>
                      <select
                        id="drive-quelle"
                        className="input"
                        value={gewaehlt}
                        onChange={(e) => setGewaehlt(e.target.value)}
                      >
                        <option value="">— bitte wählen —</option>
                        {quellen.map((q) => (
                          <option key={q.id} value={q.id}>{q.name}</option>
                        ))}
                      </select>
                      <button
                        className="btn btn-primary w-full"
                        onClick={() => void ausDrive()}
                        disabled={!gewaehlt}
                      >
                        <CloudUpload className="h-4 w-4" /> Ordner übernehmen
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {(phase === 'laeuft' || phase === 'fertig' || phase === 'fehler') && (
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-semibold">
                  {phase === 'fertig' ? 'Fertig' : phase === 'fehler' ? 'Abgebrochen' : 'Läuft …'}
                </p>
                <p className="text-xs tabular-nums text-muted">{prozent} %</p>
              </div>

              {/* Fortschrittsbalken über die ganze Breite */}
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--accent-soft)]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    phase === 'fehler' ? 'bg-[var(--danger)]' : 'bg-[var(--accent)]'
                  }`}
                  style={{ width: `${prozent}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                <div className="rounded-xl border border-[var(--line)] px-2.5 py-1.5">
                  <p className="text-muted">Dateien</p>
                  <p className="font-semibold tabular-nums">
                    {stand.dateien}
                    {stand.gesamtDateien ? ` / ${stand.gesamtDateien}` : ''}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--line)] px-2.5 py-1.5">
                  <p className="text-muted">Übertragen</p>
                  <p className="font-semibold tabular-nums">{groesse(stand.bytes)}</p>
                </div>
                {stand.ordner > 0 && (
                  <div className="rounded-xl border border-[var(--line)] px-2.5 py-1.5">
                    <p className="text-muted">Ordner</p>
                    <p className="font-semibold tabular-nums">{stand.ordner}</p>
                  </div>
                )}
                {stand.uebersprungen > 0 && (
                  <div className="rounded-xl border border-[var(--line)] px-2.5 py-1.5">
                    <p className="text-muted">Übersprungen</p>
                    <p className="font-semibold tabular-nums">{stand.uebersprungen}</p>
                  </div>
                )}
                {stand.fehler > 0 && (
                  <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-2.5 py-1.5">
                    <p className="text-[var(--danger)]">Fehler</p>
                    <p className="font-semibold tabular-nums text-[var(--danger)]">{stand.fehler}</p>
                  </div>
                )}
              </div>

              {phase === 'laeuft' && stand.aktuell && (
                <p className="truncate text-[11px] text-muted">gerade: {stand.aktuell}</p>
              )}
            </div>
          )}

          {fehler && (
            <p className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-[11.5px] text-[var(--danger)]">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {fehler}
            </p>
          )}
        </div>

        <div className="shrink-0 border-t border-[var(--line)] px-4 py-3">
          {phase === 'laeuft' ? (
            <div className="flex gap-2">
              <button
                className="btn btn-ghost flex-1"
                onClick={() => {
                  abbruch.current = true;
                  setFehler('Wird abgebrochen …');
                }}
              >
                Abbrechen
              </button>
              <button className="btn btn-primary flex-1" disabled>
                <Loader2 className="h-4 w-4 animate-spin" /> läuft
              </button>
            </div>
          ) : (
            <button className="btn btn-primary w-full" onClick={onClose}>
              {phase === 'fertig' ? <CheckCircle2 className="h-4 w-4" /> : null}
              {phase === 'fertig' ? 'Schließen' : 'Abbrechen'}
            </button>
          )}
        </div>
      </div>

      {/* Verstecktes Feld für den Ordner-Weg */}
      <input
        ref={ordnerFeld}
        type="file"
        className="hidden"
        /* webkitdirectory ist nicht im TS-Typ — als Attribut gesetzt */
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        multiple
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) void vomRechner(files);
          e.target.value = '';
        }}
      />
    </div>
  );

  return typeof document === 'undefined' ? inhalt : createPortal(inhalt, document.body);
}

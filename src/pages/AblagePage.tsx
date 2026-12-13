import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, FileText, Folder, Inbox, Trash2, Upload } from 'lucide-react';
import { api, getToken } from '../lib/api';
import { navigate } from '../App';
import { PageHead, Shell } from '../components/Shell';
import { Modal } from '../components/Modal';
import type { NodeItem } from '../lib/types';

const CHUNK = 8 * 1024 * 1024;

/**
 * Sammelablage: alles, was noch nicht in den Ordnerbaum passt, landet hier —
 * und wird von hier aus per Verschieben einsortiert.
 */
export function AblagePage() {
  const [ordner, setOrdner] = useState<NodeItem | null>(null);
  const [kinder, setKinder] = useState<NodeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hochladen, setHochladen] = useState<Array<{ name: string; percent: number }>>([]);
  const [verschieben, setVerschieben] = useState<NodeItem | null>(null);
  const [ziele, setZiele] = useState<Array<{ id: string; name: string; pfad: string }>>([]);
  const [busy, setBusy] = useState(false);
  const dateiFeld = useRef<HTMLInputElement | null>(null);

  const laden = useCallback(async () => {
    try {
      const daten = await api<{ ordner: NodeItem; kinder: NodeItem[] }>('/nodes/ablage');
      setOrdner(daten.ordner);
      setKinder(daten.kinder);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sammelablage konnte nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void laden();
  }, [laden]);

  async function hochladenDateien(files: FileList | File[]) {
    if (!ordner) return;
    for (const datei of Array.from(files)) {
      setHochladen((alt) => [...alt, { name: datei.name, percent: 0 }]);
      try {
        const start = await api<{ uploadId: string }>('/uploads/init', {
          body: { parentId: ordner.id, name: datei.name, size: datei.size, mime: datei.type || undefined },
        });
        const teile = Math.max(1, Math.ceil(datei.size / CHUNK));
        for (let i = 0; i < teile; i++) {
          const stueck = datei.slice(i * CHUNK, Math.min(datei.size, (i + 1) * CHUNK));
          await api(`/uploads/${start.uploadId}/${i}`, { method: 'PUT', raw: await stueck.arrayBuffer() });
          setHochladen((alt) =>
            alt.map((h) => (h.name === datei.name ? { ...h, percent: Math.round(((i + 1) / teile) * 95) } : h)),
          );
        }
        await api(`/uploads/${start.uploadId}/complete`, { method: 'POST', body: {} });
        setHochladen((alt) => alt.map((h) => (h.name === datei.name ? { ...h, percent: 100 } : h)));
      } catch (e) {
        setError(e instanceof Error ? `${datei.name}: ${e.message}` : 'Upload fehlgeschlagen.');
      }
    }
    window.setTimeout(() => setHochladen([]), 1200);
    await laden();
  }

  async function zieleLaden() {
    try {
      const daten = await api<{ nodes: NodeItem[] }>('/nodes/tree');
      const alle = daten.nodes;
      const nachId = new Map(alle.map((n) => [n.id, n]));
      const pfad = (start: NodeItem | undefined): string => {
        const teile: string[] = [];
        let lauf = start;
        let schutz = 0;
        while (lauf && schutz++ < 40) {
          teile.unshift(lauf.name);
          lauf = lauf.parentId ? nachId.get(lauf.parentId) : undefined;
        }
        return teile.join(' / ');
      };
      setZiele(
        alle
          .filter((n) => n.kind === 'folder' && n.special !== 'inbox' && !n.shared)
          .map((n) => ({ id: n.id, name: n.name, pfad: pfad(n) }))
          .sort((a, b) => a.pfad.localeCompare(b.pfad, 'de')),
      );
    } catch {
      setZiele([]);
    }
  }

  async function einsortieren(zielId: string | null) {
    if (!verschieben) return;
    setBusy(true);
    try {
      await api(`/nodes/${verschieben.id}`, { method: 'PATCH', body: { parentId: zielId } });
      setVerschieben(null);
      await laden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verschieben fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function inPapierkorb(node: NodeItem) {
    if (!confirm(`„${node.name}" in den Papierkorb legen?`)) return;
    await api(`/nodes/${node.id}`, { method: 'DELETE' });
    await laden();
  }

  const ordnerKinder = useMemo(() => kinder.filter((k) => k.kind === 'folder'), [kinder]);
  const dateiKinder = useMemo(() => kinder.filter((k) => k.kind === 'file'), [kinder]);

  return (
    <Shell tab="ablage">
      <div className="scroll-thin h-full overflow-auto p-4">
        <div className="mx-auto max-w-3xl">
          <PageHead
            eyebrow="Zwischenlager"
            title="Sammelablage"
            hint="Für alles, was noch keinen Platz im Baum hat: hochladen, sammeln, später mit „Einpflegen“ in den richtigen Ordner schieben."
            action={
              <button className="btn btn-primary" onClick={() => dateiFeld.current?.click()} disabled={!ordner}>
                <Upload className="h-4 w-4" /> Hochladen
              </button>
            }
          />

          {error && (
            <p className="mb-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]">{error}</p>
          )}

          {hochladen.length > 0 && (
            <div className="mb-3 space-y-2">
              {hochladen.map((h) => (
                <div key={h.name} className="card p-3">
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="truncate">{h.name}</span>
                    <span className="text-muted">{h.percent}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--accent-soft)]">
                    <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${h.percent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-[var(--surface-2)]" />
              ))}
            </div>
          ) : kinder.length === 0 ? (
            <div
              className="card flex flex-col items-center gap-2 px-6 py-14 text-center"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                if (e.dataTransfer.files?.length) {
                  e.preventDefault();
                  void hochladenDateien(e.dataTransfer.files);
                }
              }}
            >
              <Inbox className="h-6 w-6 text-[var(--accent)]" />
              <p className="serif text-lg">Noch nichts gesammelt</p>
              <p className="max-w-sm text-[12px] text-muted">
                Dateien hier ablegen oder hochladen. Von hier aus einsortieren, wenn der Platz im Baum klar ist.
              </p>
              <button className="btn btn-ghost mt-2" onClick={() => dateiFeld.current?.click()}>
                <Upload className="h-4 w-4" /> Datei wählen
              </button>
            </div>
          ) : (
            <div
              className="space-y-1.5"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                if (e.dataTransfer.files?.length) {
                  e.preventDefault();
                  void hochladenDateien(e.dataTransfer.files);
                }
              }}
            >
              {[...ordnerKinder, ...dateiKinder].map((kind) => (
                <div key={kind.id} className="card flex items-center gap-2 p-2.5">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => (kind.kind === 'folder' ? navigate('#/files') : navigate(`#/datei/${kind.id}`))}
                  >
                    {kind.kind === 'folder' ? (
                      <Folder className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    ) : (
                      <FileText className="h-4 w-4 shrink-0 text-muted" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px]">{kind.name}</span>
                      <span className="block text-[10.5px] text-muted">
                        {kind.kind === 'folder' ? 'Ordner' : `${(kind.size / 1024).toFixed(0)} KB`} ·{' '}
                        {new Date(kind.updatedAt).toLocaleDateString('de-DE')}
                      </span>
                    </span>
                  </button>
                  <button
                    className="btn btn-ghost !px-2 !py-1.5 text-[11px]"
                    onClick={() => {
                      setVerschieben(kind);
                      void zieleLaden();
                    }}
                    title="In den Baum einpflegen"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" /> Einpflegen
                  </button>
                  <button className="btn btn-ghost !px-1.5 !py-1.5" onClick={() => void inPapierkorb(kind)} title="Löschen">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <input
        ref={dateiFeld}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void hochladenDateien(e.target.files);
          e.target.value = '';
        }}
      />

      {verschieben && (
        <Modal title="Einpflegen" subtitle={verschieben.name} onClose={() => setVerschieben(null)}>
          <div className="space-y-2">
            <button
              className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border border-[var(--line)] px-3 text-left text-[12.5px] hover:border-[var(--accent)]"
              onClick={() => void einsortieren(null)}
              disabled={busy}
            >
              <Folder className="h-4 w-4 text-[var(--accent)]" /> Oberste Ebene
            </button>
            <div className="scroll-thin max-h-72 overflow-auto rounded-xl border border-[var(--line)]">
              {ziele.length === 0 ? (
                <p className="px-3 py-4 text-center text-[12px] text-muted">Keine Zielordner vorhanden.</p>
              ) : (
                ziele.map((ziel) => (
                  <button
                    key={ziel.id}
                    className="flex min-h-[40px] w-full items-center gap-2 border-b border-[var(--line)] px-3 text-left last:border-0 hover:bg-[var(--accent-soft)]"
                    onClick={() => void einsortieren(ziel.id)}
                    disabled={busy}
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    <span className="min-w-0 flex-1 truncate text-[12px]">{ziel.pfad}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </Modal>
      )}
    </Shell>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, GraduationCap, Loader2, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { PageHead, Shell } from '../components/Shell';
import { Modal } from '../components/Modal';

type Note = {
  id: number;
  titel: string;
  art: string;
  wert: number;
  gewicht: number;
  datum: string | null;
  notiz: string | null;
};

type Fach = { id: number; name: string; position: number; schnitt: number | null; noten: Note[] };
type Jahr = {
  id: number;
  name: string;
  system: 'noten' | 'punkte';
  von: string | null;
  bis: string | null;
  schnitt: number | null;
  faecher: Fach[];
};

const ARTEN = ['Klausur', 'Test', 'mündlich', 'Projekt', 'Sonstiges'];

function noteAnzeigen(wert: number, system: 'noten' | 'punkte'): string {
  if (system === 'noten') return Number(wert).toFixed(1).replace('.', ',');
  const note = Math.min(6, Math.max(1, 1 + (15 - wert) / 3));
  return `${wert} P (${note.toFixed(1).replace('.', ',')})`;
}

function schnittAnzeigen(wert: number | null): string {
  return wert === null ? '—' : wert.toFixed(2).replace('.', ',');
}

export function NotenPage() {
  const [jahre, setJahre] = useState<Jahr[]>([]);
  const [aktiv, setAktiv] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [jahrDialog, setJahrDialog] = useState(false);
  const [fachDialog, setFachDialog] = useState(false);
  const [notenDialog, setNotenDialog] = useState<Fach | null>(null);
  const [jahrForm, setJahrForm] = useState({ name: '', system: 'noten' as 'noten' | 'punkte' });
  const [fachName, setFachName] = useState('');
  const [noteForm, setNoteForm] = useState({ titel: '', art: 'Klausur', wert: '', gewicht: '1', datum: '' });
  const [busy, setBusy] = useState(false);

  const laden = useCallback(async () => {
    try {
      const daten = await api<{ jahre: Jahr[] }>('/noten');
      setJahre(daten.jahre);
      setAktiv((alt) => alt ?? daten.jahre[0]?.id ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Noten konnten nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void laden();
  }, [laden]);

  const jahr = jahre.find((j) => j.id === aktiv) ?? null;

  async function jahrAnlegen() {
    if (!jahrForm.name.trim()) return;
    setBusy(true);
    try {
      const antwort = await api<{ id: number }>('/noten/jahre', {
        body: { name: jahrForm.name.trim(), system: jahrForm.system },
      });
      setJahrDialog(false);
      setJahrForm({ name: '', system: 'noten' });
      await laden();
      setAktiv(antwort.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Schuljahr konnte nicht angelegt werden.');
    } finally {
      setBusy(false);
    }
  }

  async function fachAnlegen() {
    if (!jahr || !fachName.trim()) return;
    setBusy(true);
    try {
      await api('/noten/faecher', { body: { schuljahrId: jahr.id, name: fachName.trim() } });
      setFachDialog(false);
      setFachName('');
      await laden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fach konnte nicht angelegt werden.');
    } finally {
      setBusy(false);
    }
  }

  async function noteAnlegen() {
    if (!jahr || !notenDialog) return;
    const wert = Number(noteForm.wert.replace(',', '.'));
    const grenze = jahr.system === 'punkte' ? 15 : 6;
    if (!noteForm.titel.trim() || Number.isNaN(wert) || wert < 0 || wert > grenze) {
      setError(`Wert muss zwischen 0 und ${grenze} liegen.`);
      return;
    }
    setBusy(true);
    try {
      await api('/noten/eintraege', {
        body: {
          fachId: notenDialog.id,
          titel: noteForm.titel.trim(),
          art: noteForm.art,
          wert,
          gewicht: Number(noteForm.gewicht.replace(',', '.')) || 1,
          datum: noteForm.datum || null,
        },
      });
      setNotenDialog(null);
      setNoteForm({ titel: '', art: 'Klausur', wert: '', gewicht: '1', datum: '' });
      await laden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Note konnte nicht gespeichert werden.');
    } finally {
      setBusy(false);
    }
  }

  async function noteLoeschen(id: number) {
    if (!confirm('Diese Note löschen?')) return;
    await api(`/noten/eintraege/${id}`, { method: 'DELETE' });
    await laden();
  }

  async function jahrLoeschen(id: number) {
    if (!confirm('Schuljahr samt Fächern und Noten löschen?')) return;
    await api(`/noten/jahre/${id}`, { method: 'DELETE' });
    setAktiv(null);
    await laden();
  }

  return (
    <Shell tab="noten">
      <div className="seite scroll-thin">
        <div className="seite__innen">
          <PageHead
            eyebrow="Leistung"
            title="Noten"
            hint="Schuljahre mit Fächern und Einzelnoten. Punkte (0–15) und Noten (1–6) rechnen nebeneinander, gewichtet wird je Eintrag."
            action={
              <button className="btn btn-primary" onClick={() => setJahrDialog(true)}>
                <GraduationCap className="h-4 w-4" /> Schuljahr
              </button>
            }
          />

          {error && (
            <p className="mb-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]">{error}</p>
          )}

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-xl bg-[var(--surface-2)]" />
              ))}
            </div>
          ) : jahre.length === 0 ? (
            <div className="leer">
              <div className="leer__icon" aria-hidden="true">
                <BookOpen />
              </div>
              <div className="leer__titel">Noch kein Schuljahr</div>
              <p className="leer__satz">
                Leg das laufende Schuljahr an, wähle Punkte oder Noten und trage danach deine Fächer ein.
              </p>
              <button className="btn btn-primary" onClick={() => setJahrDialog(true)}>
                <Plus /> Schuljahr anlegen
              </button>
            </div>
          ) : (
            <>
              <div className="seg mb-3 flex-wrap">
                {jahre.map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    className="seg__knopf"
                    aria-selected={j.id === aktiv}
                    onClick={() => setAktiv(j.id)}
                  >
                    {j.name}
                    <span className="ml-1.5 text-[10px] font-medium opacity-70">
                      {j.system === 'punkte' ? 'Punkte' : 'Noten'}
                    </span>
                  </button>
                ))}
              </div>

              {jahr && (
                <>
                  <div className="mb-4 grid grid-cols-3 gap-2 sm:items-stretch">
                    <div className="kpi">
                      <p className="kpi__wert kpi__wert--akzent">{schnittAnzeigen(jahr.schnitt)}</p>
                      <p className="kpi__label">Schnitt {jahr.name}</p>
                    </div>
                    <div className="kpi">
                      <p className="kpi__wert">{jahr.faecher.length}</p>
                      <p className="kpi__label">{jahr.faecher.length === 1 ? 'Fach' : 'Fächer'}</p>
                    </div>
                    <div className="kpi">
                      <p className="kpi__wert">{jahr.faecher.reduce((n, f) => n + f.noten.length, 0)}</p>
                      <p className="kpi__label">Einzelnoten</p>
                    </div>
                    <button
                      className="iconbtn iconbtn--rand col-span-3 justify-self-end sm:col-span-1 sm:self-start"
                      onClick={() => void jahrLoeschen(jahr.id)}
                      title="Schuljahr löschen"
                      aria-label="Schuljahr löschen"
                    >
                      <Trash2 />
                    </button>
                  </div>
                  <p className="mb-3 text-[11px] text-muted">
                    {jahr.system === 'punkte'
                      ? 'Punkte werden mit Note = 1 + (15 − Punkte) / 3 umgerechnet.'
                      : 'Gewichteter Schnitt der Fächer, 1,0 ist die beste Note.'}
                  </p>

                  <div className="mb-2 flex items-center justify-between">
                    <p className="abschnitt-titel !mb-0">Fächer</p>
                    <button className="btn btn-soft" onClick={() => setFachDialog(true)}>
                      <Plus /> Fach
                    </button>
                  </div>

                  {jahr.faecher.length === 0 ? (
                    <div className="leer">
                      <div className="leer__titel">Noch keine Fächer</div>
                      <p className="leer__satz">Leg das erste an — z. B. Netzwerktechnik oder Deutsch.</p>
                      <button className="btn btn-primary" onClick={() => setFachDialog(true)}>
                        <Plus /> Fach anlegen
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {jahr.faecher.map((fach) => (
                        <div key={fach.id} className="card overflow-hidden">
                          <div className="fach__kopf flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
                            <p className="min-w-0 flex-1 truncate text-[13px] font-semibold">{fach.name}</p>
                            <span className="badge badge--accent tabular-nums">{schnittAnzeigen(fach.schnitt)}</span>
                            <button
                              className="iconbtn"
                              onClick={() => setNotenDialog(fach)}
                              title="Note eintragen"
                              aria-label={`Note in ${fach.name} eintragen`}
                            >
                              <Plus />
                            </button>
                          </div>
                          {fach.noten.length === 0 ? (
                            <p className="px-3 py-3 text-[11px] text-muted">Noch keine Note.</p>
                          ) : (
                            <ul className="liste">
                              {fach.noten.map((note) => (
                                <li key={note.id} className="liste__zeile !min-h-[44px]">
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[12px]">{note.titel}</span>
                                    <span className="block text-[10.5px] text-muted">
                                      {note.art}
                                      {note.gewicht !== 1 ? ` · zählt ${note.gewicht}×` : ''}
                                      {note.datum
                                        ? ` · ${new Date(note.datum).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' })}`
                                        : ''}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-[12px] tabular-nums">{noteAnzeigen(note.wert, jahr.system)}</span>
                                  <button
                                    className="iconbtn"
                                    onClick={() => void noteLoeschen(note.id)}
                                    title="Note löschen"
                                    aria-label="Note löschen"
                                  >
                                    <Trash2 />
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {jahrDialog && (
        <Modal title="Schuljahr anlegen" onClose={() => setJahrDialog(false)}>
          <div className="space-y-3">
            <div>
              <label className="label">Name</label>
              <input
                className="input"
                autoFocus
                value={jahrForm.name}
                onChange={(e) => setJahrForm({ ...jahrForm, name: e.target.value })}
                placeholder="z. B. 2026/27 oder 3. Semester"
              />
            </div>
            <div>
              <label className="label">System</label>
              <div className="grid grid-cols-2 gap-2">
                {(['noten', 'punkte'] as const).map((system) => (
                  <button
                    key={system}
                    className={`btn ${jahrForm.system === system ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setJahrForm({ ...jahrForm, system })}
                  >
                    {system === 'noten' ? 'Noten 1–6' : 'Punkte 0–15'}
                  </button>
                ))}
              </div>
            </div>
            <button className="btn btn-primary w-full" onClick={() => void jahrAnlegen()} disabled={busy || !jahrForm.name.trim()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Anlegen
            </button>
          </div>
        </Modal>
      )}

      {fachDialog && (
        <Modal title="Fach anlegen" subtitle={jahr?.name} onClose={() => setFachDialog(false)}>
          <div className="space-y-3">
            <div>
              <label className="label">Name</label>
              <input
                className="input"
                autoFocus
                value={fachName}
                onChange={(e) => setFachName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void fachAnlegen()}
                placeholder="z. B. LF4 Netzwerktechnik"
              />
            </div>
            <button className="btn btn-primary w-full" onClick={() => void fachAnlegen()} disabled={busy || !fachName.trim()}>
              Anlegen
            </button>
          </div>
        </Modal>
      )}

      {notenDialog && jahr && (
        <Modal title={`Note in ${notenDialog.name}`} onClose={() => setNotenDialog(null)}>
          <div className="space-y-3">
            <div>
              <label className="label">Bezeichnung</label>
              <input
                className="input"
                autoFocus
                value={noteForm.titel}
                onChange={(e) => setNoteForm({ ...noteForm, titel: e.target.value })}
                placeholder="z. B. Klausur 1"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Art</label>
                <select className="input" value={noteForm.art} onChange={(e) => setNoteForm({ ...noteForm, art: e.target.value })}>
                  {ARTEN.map((art) => (
                    <option key={art} value={art}>
                      {art}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">{jahr.system === 'punkte' ? 'Punkte (0–15)' : 'Note (1–6)'}</label>
                <input
                  className="input"
                  inputMode="decimal"
                  value={noteForm.wert}
                  onChange={(e) => setNoteForm({ ...noteForm, wert: e.target.value })}
                  placeholder={jahr.system === 'punkte' ? '12' : '2,3'}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Gewicht</label>
                <input
                  className="input"
                  inputMode="decimal"
                  value={noteForm.gewicht}
                  onChange={(e) => setNoteForm({ ...noteForm, gewicht: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Datum</label>
                <input
                  className="input"
                  type="date"
                  value={noteForm.datum}
                  onChange={(e) => setNoteForm({ ...noteForm, datum: e.target.value })}
                />
              </div>
            </div>
            <button className="btn btn-primary w-full" onClick={() => void noteAnlegen()} disabled={busy || !noteForm.titel.trim()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Speichern
            </button>
          </div>
        </Modal>
      )}
    </Shell>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, GraduationCap, Loader2, Pencil, Plus, Tags, Trash2, X } from 'lucide-react';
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

/** Prüfungstyp eines Schuljahres: Name und feste Gewichtung. */
type Typ = { id: number; name: string; gewicht: number };

type Fach = {
  id: number;
  name: string;
  position: number;
  schnitt: number | null;
  /** Lehrkräfte des Fachs — zwei sind der Normalfall, jede schreibt eigene Prüfungen. */
  lehrer: string[];
  /** Prüfungstypen, die in diesem Fach gelten; leer heißt: alle des Schuljahrs. */
  typen: string[];
  noten: Note[];
};
type Jahr = {
  id: number;
  name: string;
  system: 'noten' | 'punkte';
  von: string | null;
  bis: string | null;
  schnitt: number | null;
  typen: Typ[];
  faecher: Fach[];
};

/** Zeile im Bearbeiten-Dialog; `id` fehlt bei neuen Einträgen. */
type PlanTyp = { key: string; id: number | null; name: string; gewicht: string };
type PlanFach = { key: string; id: number | null; name: string; lehrer: string[]; typen: string[] };

let planZaehler = 0;
function neuerPlanKey(): string {
  planZaehler += 1;
  return `plan-${planZaehler}`;
}

function noteAnzeigen(wert: number, system: 'noten' | 'punkte'): string {
  if (system === 'noten') return Number(wert).toFixed(1).replace('.', ',');
  const note = Math.min(6, Math.max(1, 1 + (15 - wert) / 3));
  return `${wert} P (${note.toFixed(1).replace('.', ',')})`;
}

function schnittAnzeigen(wert: number | null): string {
  return wert === null ? '—' : wert.toFixed(2).replace('.', ',');
}

function gewichtAnzeigen(wert: number): string {
  return Number(wert).toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
}

export function NotenPage() {
  const [jahre, setJahre] = useState<Jahr[]>([]);
  const [aktiv, setAktiv] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [jahrDialog, setJahrDialog] = useState(false);
  const [notenDialog, setNotenDialog] = useState<Fach | null>(null);
  const [jahrForm, setJahrForm] = useState({ name: '', system: 'noten' as 'noten' | 'punkte' });
  const [noteForm, setNoteForm] = useState({ titel: '', art: '', wert: '', gewicht: '1', datum: '' });
  const [busy, setBusy] = useState(false);
  /** Bearbeiten-Dialog: Fächer, Lehrkräfte und Prüfungstypen eines Schuljahrs. */
  const [planOffen, setPlanOffen] = useState(false);
  const [planTypen, setPlanTypen] = useState<PlanTyp[]>([]);
  const [planFaecher, setPlanFaecher] = useState<PlanFach[]>([]);
  const [lehrerEingabe, setLehrerEingabe] = useState<Record<string, string>>({});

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

  /** Typen, die im offenen Fach gelten, und der gewählte davon (Gewicht ist fest). */
  const fachTypen = typenImFach(notenDialog);
  const gewaehlterTyp = fachTypen.find((t) => t.name === noteForm.art) ?? null;

  function notenDialogOeffnen(fach: Fach) {
    setNotenDialog(fach);
    setNoteForm({
      titel: '',
      art: typenImFach(fach)[0]?.name ?? '',
      wert: '',
      gewicht: '1',
      datum: '',
    });
  }

  async function noteAnlegen() {
    if (!jahr || !notenDialog) return;
    const wert = Number(noteForm.wert.replace(',', '.'));
    const grenze = jahr.system === 'punkte' ? 15 : 6;
    if (!noteForm.titel.trim() || Number.isNaN(wert) || wert < 0 || wert > grenze) {
      setError(`Wert muss zwischen 0 und ${grenze} liegen.`);
      return;
    }
    if (fachTypen.length && !gewaehlterTyp) {
      setError('Bitte einen Prüfungstyp wählen.');
      return;
    }
    setBusy(true);
    try {
      await api('/noten/eintraege', {
        body: {
          fachId: notenDialog.id,
          titel: noteForm.titel.trim(),
          art: gewaehlterTyp?.name ?? (noteForm.art.trim() || 'Sonstig'),
          wert,
          // Bei einem Prüfungstyp kommt die Gewichtung vom Typ, nicht aus dem Formular.
          gewicht: gewaehlterTyp?.gewicht ?? (Number(noteForm.gewicht.replace(',', '.')) || 1),
          datum: noteForm.datum || null,
        },
      });
      setNotenDialog(null);
      setNoteForm({ titel: '', art: '', wert: '', gewicht: '1', datum: '' });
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

  /** Prüfungstypen, die in einem Fach zur Wahl stehen. */
  function typenImFach(fach: Fach | null): Typ[] {
    if (!jahr) return [];
    if (!fach || fach.typen.length === 0) return jahr.typen;
    return jahr.typen.filter((t) => fach.typen.includes(t.name));
  }

  /** Bearbeiten-Dialog mit dem aktuellen Stand des Schuljahrs füllen. */
  function planOeffnen(): void {
    if (!jahr) return;
    setPlanTypen(
      jahr.typen.map((t) => ({ key: neuerPlanKey(), id: t.id, name: t.name, gewicht: gewichtAnzeigen(t.gewicht) })),
    );
    setPlanFaecher(
      jahr.faecher.map((f) => ({
        key: neuerPlanKey(),
        id: f.id,
        name: f.name,
        lehrer: [...f.lehrer],
        typen: [...f.typen],
      })),
    );
    setLehrerEingabe({});
    setError(null);
    setPlanOffen(true);
  }

  function planTypAendern(key: string, aenderung: Partial<PlanTyp>): void {
    setPlanTypen((alt) => alt.map((t) => (t.key === key ? { ...t, ...aenderung } : t)));
  }

  function planFachAendern(key: string, aenderung: Partial<PlanFach>): void {
    setPlanFaecher((alt) => alt.map((f) => (f.key === key ? { ...f, ...aenderung } : f)));
  }

  /** Lehrkraft zu einem Fach hinzufügen — mehrere sind ausdrücklich vorgesehen. */
  function lehrerHinzu(fach: PlanFach): void {
    const name = (lehrerEingabe[fach.key] ?? '').trim();
    if (!name || fach.lehrer.includes(name)) return;
    planFachAendern(fach.key, { lehrer: [...fach.lehrer, name] });
    setLehrerEingabe((alt) => ({ ...alt, [fach.key]: '' }));
  }

  function lehrerWeg(fach: PlanFach, name: string): void {
    planFachAendern(fach.key, { lehrer: fach.lehrer.filter((l) => l !== name) });
  }

  /** Prüfungstyp im Fach an- oder abwählen; ohne Auswahl gelten alle Typen. */
  function fachTypUmschalten(fach: PlanFach, name: string): void {
    planFachAendern(fach.key, {
      typen: fach.typen.includes(name) ? fach.typen.filter((t) => t !== name) : [...fach.typen, name],
    });
  }

  /** Fach entfernen — seine Noten gehen mit, deshalb vorher fragen. */
  function planFachWeg(fach: PlanFach): void {
    const alt = jahr?.faecher.find((f) => f.id === fach.id);
    const noten = alt ? alt.noten.length : 0;
    if (noten > 0 && !confirm(`„${fach.name}“ samt ${noten} ${noten === 1 ? 'Note' : 'Noten'} löschen?`)) return;
    setPlanFaecher((liste) => liste.filter((f) => f.key !== fach.key));
  }

  /**
   * Alles auf einmal sichern: Typen, Fächer, Lehrkräfte und die Typauswahl je
   * Fach. Was im Dialog fehlt, wird gelöscht — Fächer samt Noten.
   */
  async function planSpeichern(): Promise<void> {
    if (!jahr) return;
    const typen: Array<{ id: number | null; name: string; gewicht: number }> = [];
    for (const typ of planTypen) {
      const name = typ.name.trim();
      if (!name) continue;
      const gewicht = Number(typ.gewicht.replace(',', '.'));
      if (!Number.isFinite(gewicht) || gewicht <= 0) {
        setError(`Gewichtung von „${name}“ muss größer als 0 sein.`);
        return;
      }
      typen.push({ id: typ.id, name, gewicht });
    }
    const faecher: Array<{ id: number | null; name: string; lehrer: string[]; typen: string[] }> = [];
    for (const fach of planFaecher) {
      const name = fach.name.trim();
      if (!name) continue;
      faecher.push({
        id: fach.id,
        name,
        lehrer: fach.lehrer,
        typen: fach.typen.filter((t) => typen.some((x) => x.name.toLowerCase() === t.toLowerCase())),
      });
    }
    const bleibt = new Set(faecher.map((f) => f.id).filter((id): id is number => id !== null));
    const weg = jahr.faecher.filter((f) => !bleibt.has(f.id));
    if (weg.length) {
      const namen = weg.map((f) => f.name).join(', ');
      const noten = weg.reduce((summe, f) => summe + f.noten.length, 0);
      if (!confirm(`${namen} wird gelöscht${noten ? ` — samt ${noten} ${noten === 1 ? 'Note' : 'Noten'}` : ''}. Fortfahren?`)) {
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/noten/jahre/${jahr.id}/plan`, { method: 'PUT', body: { typen, faecher } });
      setPlanOffen(false);
      await laden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Schuljahr konnte nicht gespeichert werden.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell tab="noten">
      <div className="seite scroll-thin">
        <div className="seite__innen">
          <PageHead
            eyebrow="Leistung"
            title="Noten"
            hint="Schuljahre mit Fächern und Einzelnoten. Prüfungstypen legen fest, wie stark eine Art zählt; beim Eintragen ist die Gewichtung deshalb fest."
            action={
              <>
                {jahr && (
                  <button className="btn btn-soft" onClick={planOeffnen}>
                    <Pencil className="h-4 w-4" /> Bearbeiten
                  </button>
                )}
                <button className="btn btn-primary" onClick={() => setJahrDialog(true)}>
                  <GraduationCap className="h-4 w-4" /> Schuljahr
                </button>
              </>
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

                  <div className="mb-2">
                    <p className="abschnitt-titel !mb-0">Prüfungstypen</p>
                  </div>
                  {jahr.typen.length === 0 ? (
                    <p className="mb-4 text-[11px] text-muted">
                      Noch keine Typen — beim Eintragen wählst du dann Art und Gewicht frei. Anlegen und
                      gewichten über „Bearbeiten“ oben.
                    </p>
                  ) : (
                    <p className="mb-4 flex flex-wrap gap-1.5">
                      {jahr.typen.map((t) => (
                        <span key={t.id} className="badge">
                          {t.name} · {gewichtAnzeigen(t.gewicht)}×
                        </span>
                      ))}
                    </p>
                  )}

                  <div className="mb-2">
                    <p className="abschnitt-titel !mb-0">Fächer</p>
                  </div>

                  {jahr.faecher.length === 0 ? (
                    <div className="leer">
                      <div className="leer__titel">Noch keine Fächer</div>
                      <p className="leer__satz">
                        Leg das erste an — z. B. Netzwerktechnik oder Deutsch. Fächer, Lehrkräfte und
                        Prüfungstypen stehen zusammen unter „Bearbeiten“.
                      </p>
                      <button className="btn btn-primary" onClick={planOeffnen}>
                        <Pencil /> Fächer eintragen
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {jahr.faecher.map((fach) => (
                        <div key={fach.id} className="card overflow-hidden">
                          <div className="fach__kopf flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px] font-semibold">{fach.name}</p>
                              {fach.lehrer.length > 0 && (
                                <p className="truncate text-[10.5px] text-muted">{fach.lehrer.join(' · ')}</p>
                              )}
                            </div>
                            <span className="badge badge--accent tabular-nums">{schnittAnzeigen(fach.schnitt)}</span>
                            <button
                              className="iconbtn"
                              onClick={() => notenDialogOeffnen(fach)}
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
                                      {note.gewicht !== 1 ? ` · zählt ${gewichtAnzeigen(note.gewicht)}×` : ''}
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

      {planOffen && jahr && (
        <Modal
          title="Schuljahr bearbeiten"
          subtitle={`${jahr.name} · Fächer, Lehrkräfte und Prüfungstypen`}
          onClose={() => setPlanOffen(false)}
          wide
        >
          <div className="space-y-5">
            <section>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="abschnitt-titel !mb-0">Prüfungstypen</p>
                <button
                  className="btn btn-soft"
                  onClick={() =>
                    setPlanTypen((alt) => [
                      ...alt,
                      { key: neuerPlanKey(), id: null, name: '', gewicht: '1' },
                    ])
                  }
                >
                  <Plus /> Typ
                </button>
              </div>
              {planTypen.length === 0 ? (
                <p className="text-[11.5px] text-muted">
                  Noch keine Typen. Beispiele: Schulaufgabe mit 1, Ex mit 0,5, mündlich mit 1. Die Gewichtung
                  gehört dem Typ und gilt damit für jede Note dieses Typs.
                </p>
              ) : (
                <ul className="space-y-2">
                  {planTypen.map((typ) => (
                    <li key={typ.key} className="flex items-center gap-2">
                      <input
                        className="input min-w-0 flex-1"
                        aria-label="Name des Prüfungstyps"
                        placeholder="z. B. Schulaufgabe"
                        value={typ.name}
                        onChange={(e) => planTypAendern(typ.key, { name: e.target.value })}
                      />
                      <input
                        className="input w-[5.5rem] shrink-0"
                        aria-label="Gewichtung"
                        inputMode="decimal"
                        value={typ.gewicht}
                        onChange={(e) => planTypAendern(typ.key, { gewicht: e.target.value })}
                      />
                      <button
                        className="iconbtn"
                        title="Typ entfernen"
                        aria-label={`${typ.name || 'Typ'} entfernen`}
                        onClick={() => setPlanTypen((alt) => alt.filter((t) => t.key !== typ.key))}
                      >
                        <Trash2 />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="abschnitt-titel !mb-0">Fächer</p>
                <button
                  className="btn btn-soft"
                  onClick={() =>
                    setPlanFaecher((alt) => [
                      ...alt,
                      { key: neuerPlanKey(), id: null, name: '', lehrer: [], typen: [] },
                    ])
                  }
                >
                  <Plus /> Fach
                </button>
              </div>
              {planFaecher.length === 0 ? (
                <p className="text-[11.5px] text-muted">Noch keine Fächer — leg das erste an.</p>
              ) : (
                <div className="space-y-2">
                  {planFaecher.map((fach) => (
                    <div key={fach.key} className="card p-3">
                      <div className="flex items-center gap-2">
                        <input
                          className="input min-w-0 flex-1"
                          aria-label="Fachname"
                          placeholder="z. B. Netzwerktechnik"
                          value={fach.name}
                          onChange={(e) => planFachAendern(fach.key, { name: e.target.value })}
                        />
                        <button
                          className="iconbtn"
                          title="Fach entfernen"
                          aria-label={`${fach.name || 'Fach'} entfernen`}
                          onClick={() => planFachWeg(fach)}
                        >
                          <Trash2 />
                        </button>
                      </div>

                      <div className="mt-3">
                        <label className="label">Lehrkräfte</label>
                        {fach.lehrer.length > 0 && (
                          <div className="mb-2 flex flex-wrap gap-1.5">
                            {fach.lehrer.map((lehrer) => (
                              <span key={lehrer} className="badge">
                                {lehrer}
                                <button
                                  className="ml-1 text-muted"
                                  title={`${lehrer} entfernen`}
                                  aria-label={`${lehrer} entfernen`}
                                  onClick={() => lehrerWeg(fach, lehrer)}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <input
                            className="input min-w-0 flex-1"
                            placeholder="Name der Lehrkraft"
                            aria-label="Name der Lehrkraft"
                            value={lehrerEingabe[fach.key] ?? ''}
                            onChange={(e) => setLehrerEingabe((alt) => ({ ...alt, [fach.key]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                lehrerHinzu(fach);
                              }
                            }}
                          />
                          <button
                            className="iconbtn iconbtn--rand"
                            title="Lehrkraft hinzufügen"
                            aria-label="Lehrkraft hinzufügen"
                            onClick={() => lehrerHinzu(fach)}
                            disabled={!(lehrerEingabe[fach.key] ?? '').trim()}
                          >
                            <Plus />
                          </button>
                        </div>
                      </div>

                      {planTypen.some((t) => t.name.trim()) && (
                        <div className="mt-3">
                          <label className="label">Prüfungstypen in diesem Fach</label>
                          <div className="flex flex-wrap gap-1.5">
                            {planTypen
                              .filter((t) => t.name.trim())
                              .map((t) => {
                                const an = fach.typen.includes(t.name.trim());
                                return (
                                  <button
                                    key={t.key}
                                    type="button"
                                    className={`badge ${an ? 'badge--accent' : ''}`}
                                    aria-pressed={an}
                                    onClick={() => fachTypUmschalten(fach, t.name.trim())}
                                  >
                                    {t.name.trim()}
                                  </button>
                                );
                              })}
                          </div>
                          <p className="hilfe">Ohne Auswahl gelten alle Typen des Schuljahrs.</p>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {error && <p className="text-[11.5px] font-medium text-[var(--danger)]">{error}</p>}

            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setPlanOffen(false)}>
                <X /> Abbrechen
              </button>
              <button className="btn btn-primary" onClick={() => void planSpeichern()} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Speichern
              </button>
            </div>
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
                <label className="label">{fachTypen.length ? 'Prüfungstyp' : 'Art'}</label>
                {fachTypen.length ? (
                  <select
                    className="input"
                    value={noteForm.art}
                    onChange={(e) => setNoteForm({ ...noteForm, art: e.target.value })}
                  >
                    {fachTypen.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name} ({gewichtAnzeigen(t.gewicht)}×)
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input"
                    value={noteForm.art}
                    onChange={(e) => setNoteForm({ ...noteForm, art: e.target.value })}
                    placeholder="z. B. Klausur"
                  />
                )}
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
                {gewaehlterTyp ? (
                  // Vom Typ vorgegeben — hier nicht änderbar.
                  <p className="input flex items-center gap-1.5 !bg-[var(--surface-2)] text-muted">
                    <Tags className="h-3.5 w-3.5" /> {gewichtAnzeigen(gewaehlterTyp.gewicht)}× fest
                  </p>
                ) : (
                  <input
                    className="input"
                    inputMode="decimal"
                    value={noteForm.gewicht}
                    onChange={(e) => setNoteForm({ ...noteForm, gewicht: e.target.value })}
                  />
                )}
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

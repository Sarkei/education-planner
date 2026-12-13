import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Copy, Link2, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { PageHead, Shell } from '../components/Shell';
import { Modal } from '../components/Modal';

type Eintrag = {
  id: string;
  titel: string;
  art: 'termin' | 'pruefung' | 'berichtsheft' | 'stunde';
  fach: string | null;
  ort: string | null;
  notiz: string | null;
  start: string;
  ende: string | null;
  ganztaegig: boolean;
  quelle: 'manuell' | 'webuntis';
  code?: string;
};

type Antwort = { eintraege: Eintrag[]; webuntis: boolean; feed: { token: string; url: string } | null };

const ARTEN: Array<{ wert: Eintrag['art']; name: string }> = [
  { wert: 'termin', name: 'Termin' },
  { wert: 'pruefung', name: 'Prüfung' },
  { wert: 'berichtsheft', name: 'Berichtsheft' },
];

const WOCHENTAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

function monatsGrenzen(jahr: number, monat: number): { von: Date; bis: Date } {
  return { von: new Date(jahr, monat, 1), bis: new Date(jahr, monat + 1, 0, 23, 59, 59) };
}

function tagSchluessel(datum: Date | string): string {
  const d = typeof datum === 'string' ? new Date(datum) : datum;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function zeitText(iso: string): string {
  return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

/** Lokale Eingabe (datetime-local) → ISO mit Zeitzone. */
function lokalZuIso(wert: string): string {
  return new Date(wert).toISOString();
}

function isoZuLokal(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Formular = {
  id?: string;
  titel: string;
  art: Eintrag['art'];
  fach: string;
  ort: string;
  start: string;
  ende: string;
  ganztaegig: boolean;
  notiz: string;
};

function leeresFormular(tag: Date): Formular {
  const start = new Date(tag.getFullYear(), tag.getMonth(), tag.getDate(), 8, 0);
  const ende = new Date(start.getTime() + 45 * 60_000);
  return {
    titel: '',
    art: 'termin',
    fach: '',
    ort: '',
    start: isoZuLokal(start.toISOString()),
    ende: isoZuLokal(ende.toISOString()),
    ganztaegig: false,
    notiz: '',
  };
}

export function KalenderPage() {
  const heute = new Date();
  const [jahr, setJahr] = useState(heute.getFullYear());
  const [monat, setMonat] = useState(heute.getMonth());
  const [gewaehlt, setGewaehlt] = useState<string>(tagSchluessel(heute));
  const [daten, setDaten] = useState<Antwort | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formular, setFormular] = useState<Formular | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [feedBusy, setFeedBusy] = useState(false);

  const laden = useCallback(async () => {
    setLoading(true);
    try {
      const { von, bis } = monatsGrenzen(jahr, monat);
      const antwort = await api<Antwort>(
        `/termine?von=${encodeURIComponent(von.toISOString())}&bis=${encodeURIComponent(bis.toISOString())}`,
      );
      setDaten(antwort);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Kalender konnte nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, [jahr, monat]);

  useEffect(() => {
    void laden();
  }, [laden]);

  const nachTag = useMemo(() => {
    const map = new Map<string, Eintrag[]>();
    for (const eintrag of daten?.eintraege ?? []) {
      const schluessel = tagSchluessel(eintrag.start);
      const liste = map.get(schluessel) ?? [];
      liste.push(eintrag);
      map.set(schluessel, liste);
    }
    return map;
  }, [daten]);

  /**
   * Raster beginnt am Montag. Vor- und Nachlauftage des Monats bleiben leer,
   * damit die Wochentage untereinander stimmen.
   */
  const raster = useMemo(() => {
    const erster = new Date(jahr, monat, 1);
    const versatz = (erster.getDay() + 6) % 7;
    const tage = new Date(jahr, monat + 1, 0).getDate();
    const zellen: Array<{ datum: Date; imMonat: boolean }> = [];
    for (let i = 0; i < versatz; i++) {
      zellen.push({ datum: new Date(jahr, monat, i - versatz + 1), imMonat: false });
    }
    for (let tag = 1; tag <= tage; tag++) zellen.push({ datum: new Date(jahr, monat, tag), imMonat: true });
    while (zellen.length % 7 !== 0) {
      const letzte = zellen[zellen.length - 1].datum;
      zellen.push({ datum: new Date(letzte.getFullYear(), letzte.getMonth(), letzte.getDate() + 1), imMonat: false });
    }
    return zellen;
  }, [jahr, monat]);

  const tagesEintraege = nachTag.get(gewaehlt) ?? [];

  function blaettern(richtung: -1 | 1) {
    const neu = new Date(jahr, monat + richtung, 1);
    setJahr(neu.getFullYear());
    setMonat(neu.getMonth());
  }

  function eintragOeffnen(eintrag: Eintrag) {
    if (eintrag.quelle !== 'manuell') return;
    setFormular({
      id: eintrag.id,
      titel: eintrag.titel,
      art: eintrag.art === 'stunde' ? 'termin' : eintrag.art,
      fach: eintrag.fach ?? '',
      ort: eintrag.ort ?? '',
      start: isoZuLokal(eintrag.start),
      ende: eintrag.ende ? isoZuLokal(eintrag.ende) : '',
      ganztaegig: eintrag.ganztaegig,
      notiz: eintrag.notiz ?? '',
    });
  }

  async function speichern() {
    if (!formular || !formular.titel.trim()) return;
    setSpeichert(true);
    try {
      const koerper = {
        titel: formular.titel.trim(),
        art: formular.art,
        fach: formular.fach.trim() || null,
        ort: formular.ort.trim() || null,
        start: lokalZuIso(formular.start),
        ende: formular.ende ? lokalZuIso(formular.ende) : null,
        ganztaegig: formular.ganztaegig,
        notiz: formular.notiz.trim() || null,
      };
      if (formular.id) await api(`/termine/${formular.id}`, { method: 'PATCH', body: koerper });
      else await api('/termine', { body: koerper });
      setFormular(null);
      await laden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Speichern fehlgeschlagen.');
    } finally {
      setSpeichert(false);
    }
  }

  async function loeschen(id: string) {
    if (!confirm('Diesen Termin löschen?')) return;
    await api(`/termine/${id}`, { method: 'DELETE' });
    setFormular(null);
    await laden();
  }

  async function feedAnlegen() {
    setFeedBusy(true);
    try {
      const antwort = await api<{ url: string }>('/termine/feed', { body: {} });
      setDaten((alt) => (alt ? { ...alt, feed: { token: '', url: antwort.url } } : alt));
      await laden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Feed konnte nicht angelegt werden.');
    } finally {
      setFeedBusy(false);
    }
  }

  async function feedNeu() {
    if (!confirm('Neuen Link erzeugen? Der bisherige Abo-Link wird ungültig.')) return;
    setFeedBusy(true);
    try {
      await api('/termine/feed/neu', { body: {} });
      await laden();
    } finally {
      setFeedBusy(false);
    }
  }

  const monatName = new Date(jahr, monat, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const tagTitel = new Date(`${gewaehlt}T12:00:00`).toLocaleDateString('de-DE', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  });

  return (
    <Shell tab="kalender">
      <div className="scroll-thin h-full overflow-auto p-4">
        <div className="mx-auto max-w-4xl">
          <PageHead
            eyebrow="Zeitplan"
            title="Kalender"
            hint={
              daten?.webuntis
                ? 'Stundenplan live aus WebUntis, dazu eigene Termine, Prüfungen und Berichtshefte.'
                : 'Eigene Termine, Prüfungen und Berichtshefte. WebUntis ist für diesen Server nicht eingerichtet.'
            }
            action={
              <button className="btn btn-primary" onClick={() => setFormular(leeresFormular(new Date(`${gewaehlt}T08:00:00`)))}>
                <CalendarPlus className="h-4 w-4" /> Eintrag
              </button>
            }
          />

          {error && (
            <p className="mb-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]">{error}</p>
          )}

          <div className="card mb-4 p-3">
            <div className="mb-3 flex items-center justify-between gap-2">
              <button className="btn btn-ghost !px-2" onClick={() => blaettern(-1)} title="Vorheriger Monat">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <p className="serif text-[17px]">{monatName}</p>
              <div className="flex items-center gap-1">
                <button
                  className="btn btn-ghost !px-2"
                  onClick={() => {
                    setJahr(heute.getFullYear());
                    setMonat(heute.getMonth());
                    setGewaehlt(tagSchluessel(heute));
                  }}
                  title="Zu heute"
                >
                  <CalendarDays className="h-4 w-4" />
                </button>
                <button className="btn btn-ghost !px-2" onClick={() => blaettern(1)} title="Nächster Monat">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[10.5px] uppercase tracking-wide text-muted">
              {WOCHENTAGE.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>

            {loading && !daten ? (
              <div className="mt-1 grid grid-cols-7 gap-1">
                {Array.from({ length: 35 }).map((_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-lg bg-[var(--surface-2)]" />
                ))}
              </div>
            ) : (
              <div className="mt-1 grid grid-cols-7 gap-1">
                {raster.map((zelle) => {
                  const schluessel = tagSchluessel(zelle.datum);
                  const liste = nachTag.get(schluessel) ?? [];
                  const istHeute = schluessel === tagSchluessel(new Date());
                  const gewaehltTag = schluessel === gewaehlt;
                  return (
                    <button
                      key={schluessel}
                      onClick={() => setGewaehlt(schluessel)}
                      className={`flex min-h-[52px] flex-col items-start rounded-lg border p-1 text-left transition ${
                        gewaehltTag
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-transparent hover:border-[var(--line)]'
                      } ${zelle.imMonat ? '' : 'opacity-40'}`}
                    >
                      <span
                        className={`text-[11px] tabular-nums ${
                          istHeute ? 'flex h-4 w-4 items-center justify-center rounded-full bg-[var(--accent)] font-semibold text-[var(--on-accent)]' : ''
                        }`}
                      >
                        {zelle.datum.getDate()}
                      </span>
                      <span className="mt-auto flex w-full flex-wrap gap-0.5">
                        {liste.slice(0, 4).map((eintrag) => (
                          <span
                            key={eintrag.id}
                            className={`h-1.5 w-1.5 rounded-full ${
                              eintrag.art === 'pruefung'
                                ? 'bg-[var(--danger)]'
                                : eintrag.quelle === 'webuntis'
                                  ? 'bg-[var(--accent)]'
                                  : 'bg-[var(--warn)]'
                            }`}
                          />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-3 text-[10.5px] text-muted">
              <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" /> Unterricht</span>
              <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[var(--danger)]" /> Prüfung</span>
              <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[var(--warn)]" /> eigener Eintrag</span>
            </div>
          </div>

          <div className="mb-4">
            <p className="label">{tagTitel}</p>
            {tagesEintraege.length === 0 ? (
              <div className="card px-4 py-6 text-center text-[12px] text-muted">
                Nichts eingetragen.
                <button
                  className="ml-1 underline decoration-[var(--accent)]"
                  onClick={() => setFormular(leeresFormular(new Date(`${gewaehlt}T08:00:00`)))}
                >
                  Eintrag hinzufügen
                </button>
              </div>
            ) : (
              <ul className="space-y-1.5">
                {tagesEintraege.map((eintrag) => (
                  <li key={eintrag.id}>
                    <button
                      className="card flex w-full items-center gap-3 p-3 text-left transition hover:border-[var(--accent)]"
                      onClick={() => eintragOeffnen(eintrag)}
                      disabled={eintrag.quelle !== 'manuell'}
                      title={eintrag.quelle === 'manuell' ? 'Bearbeiten' : 'Aus WebUntis, nur lesbar'}
                    >
                      <span className="w-20 shrink-0 text-[11px] tabular-nums text-muted">
                        {eintrag.ganztaegig ? 'ganztags' : `${zeitText(eintrag.start)}${eintrag.ende ? `–${zeitText(eintrag.ende)}` : ''}`}
                      </span>
                      <span
                        className="h-8 w-1 shrink-0 rounded-full"
                        style={{
                          background:
                            eintrag.art === 'pruefung'
                              ? 'var(--danger)'
                              : eintrag.quelle === 'webuntis'
                                ? 'var(--accent)'
                                : 'var(--warn)',
                        }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium">{eintrag.titel}</span>
                        <span className="block truncate text-[10.5px] text-muted">
                          {[eintrag.fach, eintrag.ort, eintrag.quelle === 'webuntis' ? 'WebUntis' : null]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </span>
                      </span>
                      {eintrag.art === 'pruefung' && <span className="badge shrink-0 border-[var(--danger)] text-[var(--danger)]">Prüfung</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card p-4">
            <p className="serif mb-1 flex items-center gap-2 text-[15px]">
              <Link2 className="h-4 w-4 text-[var(--accent)]" /> Kalender abonnieren
            </p>
            <p className="mb-3 text-[11.5px] text-muted">
              Der Link liefert iCal mit Stundenplan, Prüfungen, Berichtsheften und eigenen Terminen. In Google Kalender:
              „Weitere Kalender" → „Per URL hinzufügen".
            </p>
            {daten?.feed ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input className="input !text-[11px]" readOnly value={daten.feed.url} />
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      void navigator.clipboard?.writeText(daten.feed!.url);
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" /> Kopieren
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a className="btn btn-ghost" href={daten.feed.url} target="_blank" rel="noreferrer">
                    <RefreshCw className="h-3.5 w-3.5" /> Feed ansehen
                  </a>
                  <button className="btn btn-ghost" onClick={() => void feedNeu()} disabled={feedBusy}>
                    Link erneuern
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn btn-primary" onClick={() => void feedAnlegen()} disabled={feedBusy}>
                {feedBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} Abo-Link erzeugen
              </button>
            )}
          </div>
        </div>
      </div>

      {formular && (
        <Modal
          title={formular.id ? 'Termin bearbeiten' : 'Neuer Eintrag'}
          onClose={() => setFormular(null)}
        >
          <div className="space-y-3">
            <div>
              <label className="label">Titel</label>
              <input
                className="input"
                autoFocus
                value={formular.titel}
                onChange={(e) => setFormular({ ...formular, titel: e.target.value })}
                placeholder="z. B. Klausur Netzwerktechnik"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Art</label>
                <select className="input" value={formular.art} onChange={(e) => setFormular({ ...formular, art: e.target.value as Eintrag['art'] })}>
                  {ARTEN.map((art) => (
                    <option key={art.wert} value={art.wert}>
                      {art.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Fach</label>
                <input
                  className="input"
                  value={formular.fach}
                  onChange={(e) => setFormular({ ...formular, fach: e.target.value })}
                  placeholder="optional"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Beginn</label>
                <input
                  className="input"
                  type="datetime-local"
                  value={formular.start}
                  onChange={(e) => setFormular({ ...formular, start: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Ende</label>
                <input
                  className="input"
                  type="datetime-local"
                  value={formular.ende}
                  onChange={(e) => setFormular({ ...formular, ende: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="label">Ort</label>
              <input
                className="input"
                value={formular.ort}
                onChange={(e) => setFormular({ ...formular, ort: e.target.value })}
                placeholder="z. B. Raum 211"
              />
            </div>
            <div>
              <label className="label">Notiz</label>
              <textarea
                className="input min-h-[72px]"
                value={formular.notiz}
                onChange={(e) => setFormular({ ...formular, notiz: e.target.value })}
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                id="ganztaegig"
                type="checkbox"
                checked={formular.ganztaegig}
                onChange={(e) => setFormular({ ...formular, ganztaegig: e.target.checked })}
              />
              <label htmlFor="ganztaegig" className="text-[12px]">
                ganztägig
              </label>
            </div>
            <div className="flex gap-2">
              <button className="btn btn-primary flex-1" onClick={() => void speichern()} disabled={speichert || !formular.titel.trim()}>
                {speichert ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Speichern
              </button>
              {formular.id && (
                <button className="btn btn-ghost" onClick={() => void loeschen(formular.id!)} title="Löschen">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </Shell>
  );
}

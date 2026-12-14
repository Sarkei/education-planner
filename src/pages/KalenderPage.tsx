import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Loader2, Settings, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { PageHead, Shell } from '../components/Shell';
import { Modal } from '../components/Modal';
import { navigate } from '../App';
import { Stundenplan } from './Stundenplan';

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

type Antwort = {
  eintraege: Eintrag[];
  webuntis: boolean;
  webuntisFehler?: string | null;
  feed: { token: string; url: string } | null;
};

const ARTEN: Array<{ wert: Eintrag['art']; name: string }> = [
  { wert: 'termin', name: 'Termin' },
  { wert: 'pruefung', name: 'Prüfung' },
  { wert: 'berichtsheft', name: 'Berichtsheft' },
];

const WOCHENTAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** Montag der Woche, in der `datum` liegt. */
function wochenAnfang(datum: Date): Date {
  const versatz = (datum.getDay() + 6) % 7;
  return new Date(datum.getFullYear(), datum.getMonth(), datum.getDate() - versatz);
}

function isoKw(datum: Date): number {
  const d = new Date(Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()));
  const tag = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - tag);
  const jahresStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - jahresStart.getTime()) / 864e5 + 1) / 7);
}

function wochenTitel(start: Date): string {
  const ende = new Date(start.getTime() + 6 * 864e5);
  const monat = ende.toLocaleDateString('de-DE', { month: 'short' });
  return `KW ${isoKw(start)} · ${start.getDate()}.–${ende.getDate()}. ${monat}`;
}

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
  const [ansicht, setAnsicht] = useState<'monat' | 'woche'>('monat');
  const [wocheStart, setWocheStart] = useState<Date>(() => wochenAnfang(new Date()));
  const [wocheEintraege, setWocheEintraege] = useState<Eintrag[]>([]);
  const [wocheLaden, setWocheLaden] = useState(false);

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

  /* Die Woche lädt ihren eigenen Zeitraum — der Monatsabruf deckt sie nicht ab,
     wenn die Woche über den Monatswechsel reicht. */
  useEffect(() => {
    if (ansicht !== 'woche') return;
    let abgebrochen = false;
    setWocheLaden(true);
    const von = new Date(wocheStart);
    const bis = new Date(wocheStart.getTime() + 7 * 864e5);
    api<Antwort>(
      `/termine?von=${encodeURIComponent(von.toISOString())}&bis=${encodeURIComponent(bis.toISOString())}`,
    )
      .then((antwort) => {
        if (!abgebrochen) setWocheEintraege(antwort.eintraege);
      })
      .catch((e) => {
        if (!abgebrochen) setError(e instanceof Error ? e.message : 'Woche konnte nicht geladen werden.');
      })
      .finally(() => {
        if (!abgebrochen) setWocheLaden(false);
      });
    return () => {
      abgebrochen = true;
    };
  }, [ansicht, wocheStart, daten]);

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

  const monatName = new Date(jahr, monat, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const tagTitel = new Date(`${gewaehlt}T12:00:00`).toLocaleDateString('de-DE', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  });

  return (
    <Shell tab="kalender">
      <div className="seite scroll-thin">
        <div className="seite__innen">
          <PageHead
            eyebrow="Zeitplan"
            title="Kalender"
            hint={
              daten?.webuntis
                ? 'Stundenplan live aus WebUntis, dazu eigene Termine, Prüfungen und Berichtshefte.'
                : 'Eigene Termine, Prüfungen und Berichtshefte. Für den Stundenplan in den Einstellungen die Schule verbinden.'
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

          {daten?.webuntisFehler && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--warn)]/15 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1">
                WebUntis: {daten.webuntisFehler}
              </span>
              <button className="underline decoration-[var(--accent)]" onClick={() => navigate('#/einstellungen')}>
                Zugang prüfen
              </button>
            </div>
          )}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="seg" role="tablist" aria-label="Ansicht">
            <button
              type="button"
              role="tab"
              aria-selected={ansicht === 'monat'}
              className="seg__knopf"
              onClick={() => setAnsicht('monat')}
            >
              Monat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ansicht === 'woche'}
              className="seg__knopf"
              onClick={() => {
                setAnsicht('woche');
                /* Sonst zeigt die Tagesliste unter dem Raster weiter den alten Tag
                   (oft ein leeres Wochenende), obwohl oben Unterricht steht. */
                const tage = Array.from({ length: 7 }, (_, i) =>
                  new Date(wocheStart.getFullYear(), wocheStart.getMonth(), wocheStart.getDate() + i),
                );
                const mitEintrag = tage.find((d) => (nachTag.get(tagSchluessel(d)) ?? []).length > 0);
                setGewaehlt(tagSchluessel(mitEintrag ?? tage[0]));
              }}
            >
              Woche
            </button>
            </div>
            {ansicht === 'woche' && (
              <div className="ml-auto flex items-center gap-1">
                <button className="iconbtn" onClick={() => setWocheStart(new Date(wocheStart.getTime() - 7 * 864e5))} title="Vorherige Woche" aria-label="Vorherige Woche">
                  <ChevronLeft />
                </button>
                <span className="whitespace-nowrap px-1 text-[12px] font-semibold tabular-nums">{wochenTitel(wocheStart)}</span>
                <button className="iconbtn" onClick={() => setWocheStart(new Date(wocheStart.getTime() + 7 * 864e5))} title="Nächste Woche" aria-label="Nächste Woche">
                  <ChevronRight />
                </button>
                <button className="iconbtn" onClick={() => setWocheStart(wochenAnfang(new Date()))} title="Zu dieser Woche" aria-label="Zu dieser Woche">
                  <CalendarDays />
                </button>
              </div>
            )}
          </div>

          {ansicht === 'monat' && (
          <div className="kal mb-4">
            <div className="kal__kopf">
              <button className="iconbtn" onClick={() => blaettern(-1)} title="Vorheriger Monat" aria-label="Vorheriger Monat">
                <ChevronLeft />
              </button>
              <p className="kal__monat">{monatName}</p>
              <div className="flex items-center gap-1">
                <button
                  className="iconbtn"
                  onClick={() => {
                    setJahr(heute.getFullYear());
                    setMonat(heute.getMonth());
                    setGewaehlt(tagSchluessel(heute));
                  }}
                  title="Zu heute"
                  aria-label="Zu heute"
                >
                  <CalendarDays />
                </button>
                <button className="iconbtn" onClick={() => blaettern(1)} title="Nächster Monat" aria-label="Nächster Monat">
                  <ChevronRight />
                </button>
              </div>
            </div>

            <div className="kal__wochentage">
              {WOCHENTAGE.map((tag) => (
                <span key={tag} className="kal__wochentag">
                  {tag}
                </span>
              ))}
            </div>

            {loading && !daten ? (
              <div className="kal__raster">
                {Array.from({ length: 35 }).map((_, i) => (
                  <div key={i} className="kal__zelle">
                    <span className="skelett" style={{ width: '70%', height: 12 }} />
                    <span className="skelett" style={{ width: '90%', height: 8, marginTop: 6 }} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="kal__raster">
                {raster.map((zelle) => {
                  const schluessel = tagSchluessel(zelle.datum);
                  const liste = nachTag.get(schluessel) ?? [];
                  const istHeute = schluessel === tagSchluessel(new Date());
                  const gewaehltTag = schluessel === gewaehlt;
                  return (
                    <button
                      key={schluessel}
                      onClick={() => setGewaehlt(schluessel)}
                      className={`kal__zelle${zelle.imMonat ? '' : ' kal__zelle--aus'}${gewaehltTag ? ' is-gewaehlt' : ''}`}
                      aria-label={`${zelle.datum.toLocaleDateString('de-DE')}, ${liste.length} Einträge`}
                    >
                      <span className={`kal__zahl${istHeute ? ' kal__zahl--heute' : ''}`}>{zelle.datum.getDate()}</span>
                      <span className="kal__eintraege">
                        {liste.slice(0, 3).map((eintrag) => (
                          <span key={eintrag.id} className="kal__eintrag">
                            <span
                              className={`kal__balken${
                                eintrag.art === 'pruefung'
                                  ? ' kal__balken--pruefung'
                                  : eintrag.quelle === 'webuntis'
                                    ? ''
                                    : ' kal__balken--termin'
                              }`}
                            />
                            <em>{eintrag.titel}</em>
                          </span>
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex flex-wrap gap-3 px-3 py-2 text-[10.5px] text-muted">
              <span className="flex items-center gap-1.5"><span className="kal__balken" /> Unterricht</span>
              <span className="flex items-center gap-1.5"><span className="kal__balken kal__balken--pruefung" /> Prüfung</span>
              <span className="flex items-center gap-1.5"><span className="kal__balken kal__balken--termin" /> eigener Eintrag</span>
            </div>
          </div>
          )}

          {ansicht === 'woche' && (
            wocheLaden && !wocheEintraege.length ? (
              <div className="card mb-4 p-6 text-center text-[12px] text-muted">Woche lädt …</div>
            ) : (
              <div className="mb-4">
                <Stundenplan
                  tage={Array.from({ length: 7 }, (_, i) => new Date(wocheStart.getFullYear(), wocheStart.getMonth(), wocheStart.getDate() + i))}
                  eintraege={wocheEintraege}
                  onTag={(schluessel) => {
                    const d = new Date(`${schluessel}T12:00:00`);
                    setGewaehlt(schluessel);
                    setJahr(d.getFullYear());
                    setMonat(d.getMonth());
                  }}
                />
              </div>
            )
          )}

          <div className="mb-4">
            <p className="abschnitt-titel mt-2">{tagTitel}</p>
            {tagesEintraege.length === 0 ? (
              <div className="leer">
                <div className="leer__titel">Nichts eingetragen</div>
                <p className="leer__satz">Für diesen Tag steht kein Termin, keine Prüfung und kein Berichtsheft an.</p>
                <button className="btn btn-primary" onClick={() => setFormular(leeresFormular(new Date(`${gewaehlt}T08:00:00`)))}>
                  Eintrag hinzufügen
                </button>
              </div>
            ) : (
              <ul className="space-y-1.5">
                {tagesEintraege.map((eintrag) => (
                  <li key={eintrag.id}>
                    <button
                      className="termin"
                      onClick={() => eintragOeffnen(eintrag)}
                      disabled={eintrag.quelle !== 'manuell'}
                      title={eintrag.quelle === 'manuell' ? 'Bearbeiten' : 'Aus WebUntis, nur lesbar'}
                    >
                      <span className="termin__zeit">
                        {eintrag.ganztaegig ? 'ganztags' : `${zeitText(eintrag.start)}${eintrag.ende ? `–${zeitText(eintrag.ende)}` : ''}`}
                      </span>
                      <span
                        className={`termin__balken${
                          eintrag.art === 'pruefung'
                            ? ' termin__balken--pruefung'
                            : eintrag.quelle === 'webuntis'
                              ? ''
                              : ' termin__balken--termin'
                        }`}
                      />
                      <span className="termin__haupt">
                        <span className="list__titel">{eintrag.titel}</span>
                        <span className="list__neben">
                          {[eintrag.fach, eintrag.ort, eintrag.quelle === 'webuntis' ? 'WebUntis' : null]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </span>
                      </span>
                      {eintrag.art === 'pruefung' && <span className="badge badge--danger shrink-0">Prüfung</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button className="row-item" onClick={() => navigate('#/einstellungen')}>
            <span className="datei-icon" aria-hidden="true">
              <Settings />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12.5px] font-medium">Kalender abonnieren, Schule verbinden</span>
              <span className="block text-[11px] text-muted">
                Abo-Link für Google Kalender, WebUntis-Zugang und Darstellung liegen in den Einstellungen.
              </span>
            </span>
          </button>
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

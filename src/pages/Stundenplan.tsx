import { useMemo } from 'react';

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

const TAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const TAGE_LANG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

function tagSchluessel(datum: Date | string): string {
  const d = typeof datum === 'string' ? new Date(datum) : datum;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function zeit(iso: string): string {
  return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function kurz(fach: string | null, titel: string): string {
  const wert = (fach || titel || '').split(',')[0].trim();
  return wert || 'Unterricht';
}

/**
 * Wochenraster des Stundenplans.
 *
 * Am Handy stehen die Tage untereinander (eine Spalte, lesbar ohne Querscrollen),
 * ab 640 px als Raster mit Zeitachse. Beides speist sich aus denselben Einträgen:
 * WebUntis-Stunden und eigene Termine der Woche.
 */
export function Stundenplan({
  tage,
  eintraege,
  onTag,
}: {
  tage: Date[];
  eintraege: Eintrag[];
  onTag: (schluessel: string) => void;
}) {
  /* Berichtsheft-Wochen sind keine Unterrichtsstunden — im Raster hätten sie
     einen Platz um 08:00, den es so nicht gibt. Sie stehen in Kalender und
     eigener Seite. */
  const stunden = useMemo(() => eintraege.filter((e) => e.art !== 'berichtsheft'), [eintraege]);

  const nachTag = useMemo(() => {
    const map = new Map<string, Eintrag[]>();
    for (const eintrag of stunden) {
      const schluessel = tagSchluessel(eintrag.start);
      const liste = map.get(schluessel) ?? [];
      liste.push(eintrag);
      map.set(schluessel, liste);
    }
    for (const liste of map.values()) liste.sort((a, b) => a.start.localeCompare(b.start));
    return map;
  }, [stunden]);

  const spalten = useMemo(() => {
    const belegt = tage.map((tag, i) => ({ tag, i, anzahl: (nachTag.get(tagSchluessel(tag)) ?? []).length }));
    const bisFreitag = belegt.filter((s) => s.i < 5);
    const wochenende = belegt.filter((s) => s.i >= 5 && s.anzahl > 0);
    return [...bisFreitag, ...wochenende];
  }, [tage, nachTag]);

  /** Zeilen sind die tatsächlichen Beginnzeiten der Woche — keine erfundenen Klingelzeiten. */
  const zeiten = useMemo(() => {
    const menge = new Set<string>();
    for (const eintrag of stunden) {
      if (eintrag.ganztaegig) continue;
      menge.add(zeit(eintrag.start));
    }
    return [...menge].sort();
  }, [stunden]);

  const ganztags = stunden.filter((e) => e.ganztaegig);
  const heute = tagSchluessel(new Date());

  if (!stunden.length) {
    return (
      <div className="card px-4 py-10 text-center text-[12px] text-muted">
        Keine Stunden in dieser Woche. Sobald WebUntis verbunden ist, steht hier der Plan.
      </div>
    );
  }

  return (
    <div>
      {/* Raster ab 640 px */}
      <div className="card hidden overflow-hidden sm:block">
        <div
          className="grid border-b border-[var(--line)]"
          style={{ gridTemplateColumns: `56px repeat(${spalten.length}, minmax(0, 1fr))` }}
        >
          <div />
          {spalten.map((s) => (
            <button
              key={s.i}
              onClick={() => onTag(tagSchluessel(s.tag))}
              className={`border-l border-[var(--line)] px-2 py-2 text-center text-[11px] font-medium transition hover:bg-[var(--accent-soft)] ${
                tagSchluessel(s.tag) === heute ? 'text-[var(--accent)]' : ''
              }`}
            >
              <span className="block uppercase tracking-wide text-muted">{TAGE[s.i]}</span>
              <span className="tabular-nums">{s.tag.getDate()}.</span>
            </button>
          ))}
        </div>
        <div
          className="grid"
          style={{ gridTemplateColumns: `56px repeat(${spalten.length}, minmax(0, 1fr))` }}
        >
          {zeiten.map((uhrzeit) => (
            <div key={uhrzeit} className="contents">
              <div className="border-t border-[var(--line)] px-2 py-1.5 text-right text-[10.5px] tabular-nums text-muted">
                {uhrzeit}
              </div>
              {spalten.map((s) => {
                const treffer = (nachTag.get(tagSchluessel(s.tag)) ?? []).filter(
                  (e) => !e.ganztaegig && zeit(e.start) === uhrzeit,
                );
                return (
                  <div
                    key={`${s.i}-${uhrzeit}`}
                    className="min-h-[46px] space-y-1 border-l border-t border-[var(--line)] p-1"
                  >
                    {treffer.map((e) => (
                      <button
                        key={e.id}
                        onClick={() => onTag(tagSchluessel(e.start))}
                        className="block w-full rounded-md px-1.5 py-1 text-left text-[11px] leading-snug transition hover:brightness-95"
                        style={{
                          background: 'var(--accent-soft)',
                          borderLeft: `3px solid ${
                            e.art === 'pruefung'
                              ? 'var(--danger)'
                              : e.quelle === 'webuntis'
                                ? e.code === 'cancelled'
                                  ? 'var(--muted)'
                                  : 'var(--accent)'
                                : 'var(--warn)'
                          }`,
                        }}
                        title={`${e.titel}${e.ort ? ` · ${e.ort}` : ''}`}
                      >
                        <span className={`block truncate font-medium ${e.code === 'cancelled' ? 'line-through opacity-60' : ''}`}>
                          {kurz(e.fach, e.titel)}
                        </span>
                        <span className="block truncate text-[10px] text-muted">
                          {[e.ort, e.ende ? zeit(e.ende) : null].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Am Handy: Tage untereinander */}
      <div className="space-y-3 sm:hidden">
        {spalten.map((s) => {
          const schluessel = tagSchluessel(s.tag);
          const liste = nachTag.get(schluessel) ?? [];
          return (
            <div key={s.i} className="card p-3">
              <p className={`mb-2 flex items-baseline justify-between text-[12px] ${schluessel === heute ? 'text-[var(--accent)]' : ''}`}>
                <span className="font-medium">{TAGE_LANG[s.i]}</span>
                <span className="tabular-nums text-muted">
                  {s.tag.getDate()}.{String(s.tag.getMonth() + 1).padStart(2, '0')}.
                </span>
              </p>
              {liste.length === 0 ? (
                <p className="text-[11.5px] text-muted">frei</p>
              ) : (
                <ul className="space-y-1.5">
                  {liste.map((e) => (
                    <li key={e.id} className="flex items-start gap-2">
                      <span className="w-[74px] shrink-0 text-[11px] tabular-nums text-muted">
                        {e.ganztaegig ? 'ganztags' : `${zeit(e.start)}${e.ende ? `–${zeit(e.ende)}` : ''}`}
                      </span>
                      <span
                        className="mt-0.5 h-6 w-1 shrink-0 rounded-full"
                        style={{
                          background:
                            e.art === 'pruefung'
                              ? 'var(--danger)'
                              : e.quelle === 'webuntis'
                                ? e.code === 'cancelled'
                                  ? 'var(--muted)'
                                  : 'var(--accent)'
                                : 'var(--warn)',
                        }}
                      />
                      <span className="min-w-0">
                        <span className={`block truncate text-[12px] font-medium ${e.code === 'cancelled' ? 'line-through opacity-60' : ''}`}>
                          {e.titel}
                        </span>
                        <span className="block truncate text-[10.5px] text-muted">
                          {[e.fach && e.fach !== e.titel ? e.fach : null, e.ort].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {ganztags.length > 0 && (
        <p className="mt-2 text-[11px] text-muted">
          Ganztägig: {ganztags.map((e) => e.titel).join(', ')}
        </p>
      )}
    </div>
  );
}

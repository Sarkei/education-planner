import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Copy, Download, Loader2, Plus, Printer } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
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
};

const WOCHEN_ZURUECK = 12;
const WOCHEN_VORAUS = 2;

function montag(datum: Date): Date {
  const versatz = (datum.getDay() + 6) % 7;
  return new Date(datum.getFullYear(), datum.getMonth(), datum.getDate() - versatz);
}

function tagSchluessel(datum: Date): string {
  return `${datum.getFullYear()}-${String(datum.getMonth() + 1).padStart(2, '0')}-${String(datum.getDate()).padStart(2, '0')}`;
}

function isoKw(datum: Date): number {
  const d = new Date(Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()));
  const tag = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - tag);
  const jahresStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - jahresStart.getTime()) / 864e5 + 1) / 7);
}

function zeitraum(start: Date): string {
  const ende = new Date(start.getTime() + 6 * 864e5);
  const fmt = (d: Date) =>
    `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
  return `${fmt(start)}–${fmt(ende)}${ende.getFullYear()}`;
}

export function BerichtsheftPage() {
  const { user } = useAuth();
  const [eintraege, setEintraege] = useState<Eintrag[]>([]);
  const [laden, setLaden] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState<{ montag: Date; eintrag: Eintrag | null } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [kopiert, setKopiert] = useState(false);

  const wochen = useMemo(() => {
    const start = montag(new Date());
    const liste: Date[] = [];
    for (let i = -WOCHEN_ZURUECK; i <= WOCHEN_VORAUS; i++) {
      liste.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i * 7));
    }
    return liste.reverse();
  }, []);

  const laden2 = useCallback(async () => {
    try {
      const von = new Date(wochen[wochen.length - 1].getTime() - 864e5);
      const bis = new Date(wochen[0].getTime() + 8 * 864e5);
      const antwort = await api<{ eintraege: Eintrag[] }>(
        `/termine?von=${encodeURIComponent(von.toISOString())}&bis=${encodeURIComponent(bis.toISOString())}`,
      );
      setEintraege(antwort.eintraege.filter((e) => e.art === 'berichtsheft'));
      setFehler(null);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Berichtshefte konnten nicht geladen werden.');
    } finally {
      setLaden(false);
    }
  }, [wochen]);

  useEffect(() => {
    void laden2();
  }, [laden2]);

  const nachWoche = useMemo(() => {
    const map = new Map<string, Eintrag>();
    for (const eintrag of eintraege) map.set(tagSchluessel(montag(new Date(eintrag.start))), eintrag);
    return map;
  }, [eintraege]);

  /* Zählen nur bis zur laufenden Woche — die zwei Wochen Vorlauf sind noch nicht dran. */
  const bisher = wochen.filter((w) => w.getTime() <= montag(new Date()).getTime());
  const gefuellt = bisher.filter((w) => nachWoche.has(tagSchluessel(w))).length;

  function bearbeiten(start: Date) {
    const vorhanden = nachWoche.get(tagSchluessel(start)) ?? null;
    setOffen({ montag: start, eintrag: vorhanden });
    setText(vorhanden?.notiz || '');
  }

  async function speichern() {
    if (!offen) return;
    setBusy(true);
    try {
      const start = new Date(offen.montag.getFullYear(), offen.montag.getMonth(), offen.montag.getDate(), 8, 0);
      const koerper = {
        titel: `Berichtsheft KW ${isoKw(offen.montag)}`,
        art: 'berichtsheft',
        start: start.toISOString(),
        ende: null,
        ganztaegig: false,
        notiz: text.trim() || null,
        fach: null,
        ort: null,
      };
      if (offen.eintrag) await api(`/termine/${offen.eintrag.id}`, { method: 'PATCH', body: koerper });
      else await api('/termine', { body: koerper });
      setOffen(null);
      await laden2();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function loeschen() {
    if (!offen?.eintrag || !confirm('Eintrag dieser Woche löschen?')) return;
    setBusy(true);
    try {
      await api(`/termine/${offen.eintrag.id}`, { method: 'DELETE' });
      setOffen(null);
      await laden2();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Löschen fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  /** Ausbildungsnachweis als reine Textdatei — IHK verlangt Schriftform, Text reicht zum Einpflegen. */
  function alsText(): string {
    const zeilen = [`Berichtsheft – ${user?.name ?? ''}`.trim(), ''];
    for (const woche of wochen) {
      const eintrag = nachWoche.get(tagSchluessel(woche));
      zeilen.push(`KW ${isoKw(woche)} · ${zeitraum(woche)}`);
      zeilen.push(eintrag?.notiz?.trim() || '(kein Eintrag)');
      zeilen.push('');
    }
    return zeilen.join('\n');
  }

  async function kopieren() {
    try {
      await navigator.clipboard.writeText(alsText());
      setKopiert(true);
      setTimeout(() => setKopiert(false), 2000);
    } catch {
      setFehler('Kopieren ging nicht — Text bitte selbst markieren.');
    }
  }

  /** Druckfertiges Blatt — eine Seite Papier pro Monat reicht für die IHK-Ablage. */
  function drucken() {
    const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Berichtsheft</title>
      <style>
        @page { margin: 18mm; }
        body { font-family: Georgia, 'Times New Roman', serif; color: #111; line-height: 1.45; }
        h1 { font-size: 19pt; margin: 0 0 2mm; }
        p.meta { font-family: sans-serif; font-size: 9pt; color: #555; margin: 0 0 8mm; }
        h2 { font-size: 11.5pt; margin: 7mm 0 1.5mm; border-bottom: 0.4pt solid #999; padding-bottom: 1mm; }
        pre { font-family: inherit; font-size: 10.5pt; white-space: pre-wrap; margin: 0; }
        .leer { color: #999; font-style: italic; }
      </style></head><body>
      <h1>Berichtsheft</h1>
      <p class="meta">${user?.name ?? ''} · Stand ${new Date().toLocaleDateString('de-DE')}</p>
      ${wochen
        .map((woche) => {
          const eintrag = nachWoche.get(tagSchluessel(woche));
          const text = eintrag?.notiz?.trim();
          return `<h2>KW ${isoKw(woche)} · ${zeitraum(woche)}</h2><pre class="${text ? '' : 'leer'}">${
            text ? text.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] || c) : 'kein Eintrag'
          }</pre>`;
        })
        .join('')}
      </body></html>`;
    const fenster = window.open('', '_blank');
    if (!fenster) {
      setFehler('Der Browser hat das Druckfenster blockiert — bitte Pop-ups für diese Seite erlauben.');
      return;
    }
    fenster.document.write(html);
    fenster.document.close();
    fenster.focus();
    setTimeout(() => fenster.print(), 350);
  }

  function herunterladen() {
    const blob = new Blob([alsText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Berichtsheft-${tagSchluessel(new Date())}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Shell tab="berichtsheft">
      <div className="scroll-thin h-full overflow-auto p-4">
        <div className="mx-auto max-w-3xl">
          <PageHead
            eyebrow="Ausbildung"
            title="Berichtsheft"
            hint={`${gefuellt} von ${bisher.length} Wochen eingetragen.`}
            action={
              <div className="flex gap-2">
                <button className="btn btn-ghost" onClick={() => void kopieren()}>
                  {kopiert ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Text
                </button>
                <button className="btn btn-ghost" onClick={herunterladen}>
                  <Download className="h-4 w-4" /> Datei
                </button>
                <button className="btn btn-primary" onClick={drucken}>
                  <Printer className="h-4 w-4" /> Drucken
                </button>
              </div>
            }
          />

          {fehler && (
            <p className="mb-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]">
              {fehler}
            </p>
          )}

          {laden ? (
            <p className="text-[12px] text-muted">Lädt …</p>
          ) : (
            <ul className="space-y-1.5">
              {wochen.map((woche) => {
                const eintrag = nachWoche.get(tagSchluessel(woche));
                const istAktuell = tagSchluessel(woche) === tagSchluessel(montag(new Date()));
                const vorschau = eintrag?.notiz?.trim().split('\n')[0] ?? '';
                return (
                  <li key={tagSchluessel(woche)}>
                    <button
                      className={`card flex w-full items-center gap-3 p-3 text-left transition hover:border-[var(--accent)] ${
                        istAktuell ? 'border-[var(--accent)]' : ''
                      }`}
                      onClick={() => bearbeiten(woche)}
                    >
                      <span
                        className="h-9 w-1 shrink-0 rounded-full"
                        style={{ background: eintrag ? 'var(--accent)' : 'var(--line)' }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="text-[12.5px] font-medium">KW {isoKw(woche)}</span>
                          <span className="text-[11px] tabular-nums text-muted">{zeitraum(woche)}</span>
                          {istAktuell && <span className="badge">diese Woche</span>}
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted">
                          {eintrag ? vorschau || 'ohne Text' : 'noch kein Eintrag'}
                        </span>
                      </span>
                      {eintrag ? (
                        <Check className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                      ) : (
                        <Plus className="h-4 w-4 shrink-0 text-muted" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="mt-3 flex items-start gap-2 text-[11px] text-muted">
            <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Wochen erscheinen auch im Kalender und im iCal-Abo. „Als Datei" lädt alle Wochen als Textdatei
            herunter, „Text" kopiert sie in die Zwischenablage.
          </p>
        </div>
      </div>

      {offen && (
        <Modal
          title={offen.eintrag ? `Berichtsheft KW ${isoKw(offen.montag)}` : `KW ${isoKw(offen.montag)} eintragen`}
          onClose={() => setOffen(null)}
        >
          <div className="space-y-3">
            <p className="text-[11.5px] text-muted">{zeitraum(offen.montag)}</p>
            <div>
              <label className="label">Tätigkeiten der Woche</label>
              <textarea
                className="input min-h-[180px]"
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={'z. B. Montag: Netzwerktechnik, VLAN eingerichtet\nDienstag: …'}
              />
            </div>
            <div className="flex gap-2">
              <button className="btn btn-primary flex-1" onClick={() => void speichern()} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Speichern
              </button>
              {offen.eintrag && (
                <button className="btn btn-ghost" onClick={() => void loeschen()} disabled={busy}>
                  Löschen
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </Shell>
  );
}

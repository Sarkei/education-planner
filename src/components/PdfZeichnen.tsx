import { useEffect, useRef, useState } from 'react';
import { Highlighter, Loader2, MousePointer2, Pen, Save, Type, Undo2 } from 'lucide-react';

/**
 * Bearbeitungswerkzeuge über der PDF-Seite: Text einfügen, mit dem Stift frei
 * zeichnen, Textmarker.
 *
 * Warum eine eigene Ebene: Das PDF selbst wird von pdf.js auf eine Leinwand
 * gezeichnet und ist damit nur ein Bild. Alles, was der Nutzer hinzufügt, liegt
 * als zweite Leinwand darüber und wird getrennt gesammelt. Erst beim Speichern
 * wandern die Anmerkungen in PDF-Punkten zum Server, der sie mit pdf-lib ins
 * Dokument schreibt (der Browser kann kein PDF speichern).
 *
 * Die Umrechnung ist der empfindliche Teil: gezeichnet wird in CSS-Pixeln,
 * gespeichert in PDF-Punkten. `skala` ist der Faktor, mit dem pdf.js die Seite
 * vergrößert hat (Punkte → Pixel), also gilt Punkt = Pixel / skala.
 */

export type Strich = {
  punkte: Array<{ x: number; y: number }>;
  farbe: string;
  staerke: number;
  art: 'stift' | 'marker';
};
export type TextAnmerkung = { x: number; y: number; text: string; groesse: number; farbe: string };
export type SeitenAnmerkungen = { striche: Strich[]; texte: TextAnmerkung[] };
export type Werkzeug = 'kein' | 'text' | 'stift' | 'marker';

export const LEER: SeitenAnmerkungen = { striche: [], texte: [] };

const FARBEN = ['#d1495b', '#1f6feb', '#2f9e44', '#f08c00', '#111111'];

type Props = {
  /** Größe der Seite in CSS-Pixeln (wie die Leinwand darunter). */
  breite: number;
  hoehe: number;
  /** Faktor PDF-Punkte → CSS-Pixel. */
  skala: number;
  seite: number;
  anmerkungen: Record<number, SeitenAnmerkungen>;
  setAnmerkungen: (f: (alt: Record<number, SeitenAnmerkungen>) => Record<number, SeitenAnmerkungen>) => void;
  onSpeichern: () => void;
  speichert: boolean;
  /** Nur bei Schreibrecht anzeigen. */
  darfBearbeiten: boolean;
  /** Nach dem Speichern wurde die Datei neu geladen — Zeichnung verwerfen. */
  stand: number;
};

export function PdfZeichnen({
  breite,
  hoehe,
  skala,
  seite,
  anmerkungen,
  setAnmerkungen,
  onSpeichern,
  speichert,
  darfBearbeiten,
  stand,
}: Props) {
  const [werkzeug, setWerkzeug] = useState<Werkzeug>('kein');
  const [farbe, setFarbe] = useState(FARBEN[0]);
  const [textEingabe, setTextEingabe] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const leinwand = useRef<HTMLCanvasElement | null>(null);
  const zeichnet = useRef(false);
  const aktuellerStrich = useRef<Strich | null>(null);

  const eigene = anmerkungen[seite] ?? LEER;
  const hatInhalt = eigene.striche.length > 0 || eigene.texte.length > 0;

  // Nach dem Speichern ist die Datei neu geladen — alte Zeichnung wegräumen.
  useEffect(() => {
    if (stand > 0) {
      setWerkzeug('kein');
      setTextEingabe(null);
    }
  }, [stand]);

  // Alles neu zeichnen, wenn sich Seite, Größe oder Inhalt ändert.
  useEffect(() => {
    const canvas = leinwand.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(breite * dpr);
    canvas.height = Math.floor(hoehe * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, breite, hoehe);

    const punktZuPixel = (p: { x: number; y: number }) => ({ x: p.x * skala, y: p.y * skala });

    for (const strich of eigene.striche) {
      if (!strich.punkte.length) continue;
      ctx.strokeStyle = strich.farbe;
      ctx.fillStyle = strich.farbe;
      ctx.lineWidth = Math.max(1, strich.staerke * skala);
      ctx.lineCap = strich.art === 'marker' ? 'butt' : 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = strich.art === 'marker' ? 0.35 : 1;
      if (strich.punkte.length === 1) {
        const p = punktZuPixel(strich.punkte[0]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, (strich.staerke * skala) / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      strich.punkte.forEach((p, i) => {
        const q = punktZuPixel(p);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    for (const t of eigene.texte) {
      ctx.fillStyle = t.farbe;
      ctx.font = `${t.groesse * skala}px Helvetica, Arial, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(t.text, t.x * skala, t.y * skala, Math.max(10, breite - t.x * skala - 2));
    }
  }, [eigene, breite, hoehe, skala, seite]);

  /** Mausposition in PDF-Punkten (Ursprung oben links, wie im Server erwartet). */
  function punktAus(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / skala, y: (e.clientY - r.top) / skala };
  }

  function setzeSeite(neu: SeitenAnmerkungen) {
    setAnmerkungen((alt) => ({ ...alt, [seite]: neu }));
  }

  function runter(e: React.PointerEvent<HTMLCanvasElement>) {
    if (werkzeug === 'kein') return;
    const p = punktAus(e);
    if (werkzeug === 'text') {
      setTextEingabe(p);
      setText('');
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    zeichnet.current = true;
    aktuellerStrich.current = {
      punkte: [p],
      farbe,
      staerke: werkzeug === 'marker' ? 14 : 2,
      art: werkzeug,
    };
    setzeSeite({ ...eigene, striche: [...eigene.striche, aktuellerStrich.current] });
  }

  function bewegen(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!zeichnet.current || !aktuellerStrich.current) return;
    const p = punktAus(e);
    const strich = aktuellerStrich.current;
    const letzter = strich.punkte[strich.punkte.length - 1];
    // Zu dichte Punkte kosten nur Speicher und bringen nichts.
    if (Math.hypot(p.x - letzter.x, p.y - letzter.y) < 0.8) return;
    strich.punkte.push(p);
    setzeSeite({ ...eigene, striche: [...eigene.striche] });
  }

  function hoch() {
    zeichnet.current = false;
    aktuellerStrich.current = null;
  }

  function textSetzen() {
    if (!textEingabe || !text.trim()) {
      setTextEingabe(null);
      setText('');
      return;
    }
    setzeSeite({
      ...eigene,
      texte: [...eigene.texte, { x: textEingabe.x, y: textEingabe.y, text: text.trim(), groesse: 12, farbe }],
    });
    setTextEingabe(null);
    setText('');
  }

  function rueckgaengig() {
    if (eigene.texte.length) {
      setzeSeite({ ...eigene, texte: eigene.texte.slice(0, -1) });
      return;
    }
    if (eigene.striche.length) setzeSeite({ ...eigene, striche: eigene.striche.slice(0, -1) });
  }

  /** Wie viele Seiten Anmerkungen haben (für den Speichern-Knopf). */
  const geaenderteSeiten = Object.values(anmerkungen).filter((a) => a.striche.length || a.texte.length).length;

  return (
    <>
      <canvas
        ref={leinwand}
        width={Math.floor(breite)}
        height={Math.floor(hoehe)}
        className="absolute left-0 top-0"
        style={{
          width: breite,
          height: hoehe,
          cursor: werkzeug === 'kein' ? 'default' : werkzeug === 'text' ? 'text' : 'crosshair',
          touchAction: werkzeug === 'kein' ? 'auto' : 'none',
        }}
        onPointerDown={runter}
        onPointerMove={bewegen}
        onPointerUp={hoch}
        onPointerCancel={hoch}
      />

      {textEingabe && (
        <div
          className="absolute z-10 w-56"
          style={{ left: textEingabe.x * skala, top: textEingabe.y * skala }}
        >
          <input
            autoFocus
            className="input !py-1 text-[12px]"
            value={text}
            placeholder="Text, dann Enter"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                textSetzen();
              }
              if (e.key === 'Escape') {
                setTextEingabe(null);
                setText('');
              }
            }}
            onBlur={textSetzen}
          />
        </div>
      )}

      {darfBearbeiten && (
        <div className="absolute bottom-2 left-1/2 z-20 flex -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-2 py-1.5 shadow-lg">
          <button
            className={`btn !px-2 !py-1 ${werkzeug === 'kein' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setWerkzeug('kein')}
            title="Nur ansehen (zeichnen aus)"
          >
            <MousePointer2 className="h-3.5 w-3.5" />
          </button>
          <button
            className={`btn !px-2 !py-1 ${werkzeug === 'text' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setWerkzeug('text')}
            title="Text einfügen"
          >
            <Type className="h-3.5 w-3.5" />
          </button>
          <button
            className={`btn !px-2 !py-1 ${werkzeug === 'stift' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setWerkzeug('stift')}
            title="Mit dem Stift zeichnen"
          >
            <Pen className="h-3.5 w-3.5" />
          </button>
          <button
            className={`btn !px-2 !py-1 ${werkzeug === 'marker' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setWerkzeug('marker')}
            title="Textmarker"
          >
            <Highlighter className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-[var(--line)]" />

          {FARBEN.map((f) => (
            <button
              key={f}
              className={`h-4 w-4 rounded-full border ${farbe === f ? 'ring-2 ring-[var(--accent)] ring-offset-1' : 'border-[var(--line)]'}`}
              style={{ backgroundColor: f }}
              onClick={() => setFarbe(f)}
              title={`Farbe ${f}`}
            />
          ))}

          <span className="mx-1 h-4 w-px bg-[var(--line)]" />

          <button className="btn btn-ghost !px-2 !py-1" onClick={rueckgaengig} disabled={!hatInhalt} title="Rückgängig">
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            className="btn btn-primary !px-2 !py-1"
            onClick={onSpeichern}
            disabled={speichert || geaenderteSeiten === 0}
            title="Anmerkungen ins PDF schreiben (alte Fassung bleibt als Version)"
          >
            {speichert ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span className="ml-1 text-[11px]">Speichern</span>
          </button>
        </div>
      )}
    </>
  );
}

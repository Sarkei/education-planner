import { useEffect, useRef, useState } from 'react';

/**
 * Bearbeitungsebene über der PDF-Seite: Text schreiben, mit dem Stift zeichnen,
 * mit dem Marker hervorheben, radieren, Textstellen verschieben und in der
 * Breite ziehen.
 *
 * Warum eine eigene Ebene: Das PDF selbst zeichnet pdf.js als Bild auf eine
 * Leinwand. Alles, was der Nutzer hinzufügt, liegt als zweite Leinwand darüber
 * und wird getrennt gesammelt — und zwar dauerhaft: die Anmerkungen bleiben
 * bearbeitbar und werden nicht ins Blatt eingebrannt.
 *
 * Gerechnet wird durchgehend in PDF-Punkten mit Ursprung oben links — so
 * kommen die Daten auch beim Server an. `skala` ist der Faktor Punkte → Pixel,
 * mit dem pdf.js die Seite vergrößert hat. Punkt = Pixel / skala.
 */

export type Punkt = { x: number; y: number };

export type Strich = {
  punkte: Punkt[];
  farbe: string;
  /** Strichstärke in PDF-Punkten. */
  staerke: number;
  art: 'stift' | 'marker';
};

export type TextAnmerkung = {
  /** Linke obere Ecke in PDF-Punkten. */
  x: number;
  y: number;
  /** Ungebrochener Text; Zeilenumbrüche entstehen beim Zeichnen. */
  text: string;
  groesse: number;
  farbe: string;
  /** Kastenbreite in PDF-Punkten — darin bricht der Text um. */
  breite?: number;
};

export type SeitenAnmerkungen = { striche: Strich[]; texte: TextAnmerkung[] };

export type Werkzeug = 'auswahl' | 'text' | 'stift' | 'marker' | 'radierer';

export const LEER: SeitenAnmerkungen = { striche: [], texte: [] };

/** Zeilenabstand als Vielfaches der Schriftgröße — hier und im Server gleich. */
export const ZEILENHOEHE = 1.3;

/** Kleinste Kastenbreite in PDF-Punkten. */
export const MIN_BREITE = 40;

/** Schrift für Textanmerkungen; muss zum eingebetteten Helvetica im Server passen. */
export function schrift(groesse: number) {
  return `${groesse}px Helvetica, Arial, sans-serif`;
}

let messKontext: CanvasRenderingContext2D | null = null;

/** Breite einer Textzeile in PDF-Punkten (ohne Geräteauflösung). */
export function zeilenBreite(zeile: string, groesse: number): number {
  if (!messKontext) {
    const c = document.createElement('canvas');
    messKontext = c.getContext('2d');
  }
  if (!messKontext) return zeile.length * groesse * 0.52;
  messKontext.font = schrift(groesse);
  return messKontext.measureText(zeile).width;
}

/**
 * Text auf eine Breite umbrechen (PDF-Punkte).
 *
 * Umgebrochen wird erst beim Zeichnen, nicht beim Speichern: nur so passt sich
 * der Umbruch an, wenn der Kasten breiter oder schmaler gezogen wird.
 */
export function zeilenUmbrechen(text: string, groesse: number, maxBreite: number): string[] {
  const zeilen: string[] = [];
  for (const absatz of text.split('\n')) {
    if (!absatz.trim()) {
      zeilen.push('');
      continue;
    }
    let aktuell = '';
    for (const wort of absatz.trim().split(/\s+/)) {
      const versuch = aktuell ? `${aktuell} ${wort}` : wort;
      if (!aktuell || zeilenBreite(versuch, groesse) <= maxBreite) aktuell = versuch;
      else {
        zeilen.push(aktuell);
        aktuell = wort;
      }
    }
    zeilen.push(aktuell);
  }
  return zeilen;
}

/**
 * Ausdehnung einer Textanmerkung in PDF-Punkten — für Treffer, Umriss und den
 * Griff an der rechten Kante.
 *
 * `blattBreite` (PDF-Punkte) gilt für Stellen ohne eigene Kastenbreite: die
 * brechen am Blattrand um, so wie sie früher gespeichert wurden.
 */
export function textMasse(t: TextAnmerkung, blattBreite: number) {
  const grenze = t.breite ?? Math.max(MIN_BREITE, blattBreite - t.x - 4);
  const zeilen = t.breite ? zeilenUmbrechen(t.text, t.groesse, grenze) : t.text.split('\n');
  const gemessen = Math.max(1, ...zeilen.map((z) => zeilenBreite(z, t.groesse)));
  return {
    breite: t.breite ?? gemessen,
    hoehe: zeilen.length * t.groesse * ZEILENHOEHE,
    zeilen,
  };
}

/** Liegt der Punkt auf einer Textanmerkung? */
export function trifftText(t: TextAnmerkung, p: Punkt, blattBreite: number): boolean {
  const { breite: b, hoehe: h } = textMasse(t, blattBreite);
  return p.x >= t.x - 2 && p.x <= t.x + b + 2 && p.y >= t.y - 2 && p.y <= t.y + h + 2;
}

/** Kürzester Abstand eines Punktes zu einer Strecke — Grundlage für den Radierer. */
function abstandZuStrecke(p: Punkt, a: Punkt, b: Punkt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const laenge = dx * dx + dy * dy;
  if (laenge === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / laenge;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

type Editor = {
  x: number;
  y: number;
  text: string;
  groesse: number;
  farbe: string;
  /** Index in `texte`, wenn eine bestehende Anmerkung bearbeitet wird. */
  index: number | null;
  /** Platz bis zu dem der Text bricht: eigene Kastenbreite oder Blattrand. */
  maxBreite: number;
  /** Text beim Öffnen; `null` bei einer neuen Stelle. Grundlage für „Abbrechen". */
  start: string | null;
};

type Props = {
  /** Größe der Seite in CSS-Pixeln (wie die Leinwand darunter). */
  breite: number;
  hoehe: number;
  /** Faktor PDF-Punkte → CSS-Pixel. */
  skala: number;
  seite: number;
  eigene: SeitenAnmerkungen;
  /** Ändert diese Seite; `mitVerlauf: false` für Zwischenschritte beim Zeichnen. */
  aendere: (f: (alt: SeitenAnmerkungen) => SeitenAnmerkungen, mitVerlauf?: boolean) => void;
  /** Legt einen Schritt im Rückgängig-Verlauf ab, ohne etwas zu ändern. */
  merken: () => void;
  werkzeug: Werkzeug;
  farbe: string;
  staerke: number;
  textGroesse: number;
  /** Nur bei Schreibrecht aktiv. */
  darfBearbeiten: boolean;
};

export function PdfZeichnen({
  breite,
  hoehe,
  skala,
  seite,
  eigene,
  aendere,
  merken,
  werkzeug,
  farbe,
  staerke,
  textGroesse,
  darfBearbeiten,
}: Props) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const leinwand = useRef<HTMLCanvasElement | null>(null);
  const zeichnet = useRef(false);
  const strichIndex = useRef<number | null>(null);
  /**
   * Zug an einer Textstelle: verschieben (ganze Stelle) oder an der rechten
   * Kante die Breite ändern. Ein kurzer Tipp ohne Weg öffnet den Editor.
   */
  const zug = useRef<{
    art: 'ziehen' | 'breite';
    start: Punkt;
    x0: number;
    y0: number;
    b0: number;
    index: number;
    bewegt: boolean;
  } | null>(null);
  const radiert = useRef(false);
  const feld = useRef<HTMLTextAreaElement | null>(null);
  /**
   * Der Klick, der den Editor schließt, darf nicht gleich die nächste Stelle
   * anlegen: Das Schließen läuft vor dem Klick auf dem Blatt, und der Klick
   * sieht dann noch den alten Stand. Einmal schlucken genügt.
   */
  const schloss = useRef(false);
  /**
   * Textstelle unter dem Zeiger. Sie bekommt als einzige einen Umriss — ein
   * dauerhafter Kasten um jede Stelle wäre ein Gitter über dem Blatt.
   */
  const [ueber, setUeber] = useState<{ index: number; art: 'text' | 'breite' } | null>(null);

  /** Blattbreite in PDF-Punkten — für Treffer und Umbrüche ohne eigene Breite. */
  const blattBreite = breite / skala;

  // Seitenwechsel: einen offenen Editor nicht auf die neue Seite schleppen.
  useEffect(() => {
    setEditor(null);
    setUeber(null);
  }, [seite]);

  // Eingabefeld mitwachsen lassen, damit auch drei Zeilen sichtbar sind.
  useEffect(() => {
    const el = feld.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [editor]);

  // Werkzeugwechsel beendet die Bearbeitung; der Text bleibt dabei stehen.
  useEffect(() => {
    abschliessen();
    setUeber(null);
    // Nur beim Wechsel des Werkzeugs — `abschliessen` arbeitet mit dem Stand dieses Aufrufs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [werkzeug]);

  /*
   * Klick daneben beendet die Bearbeitung, wie im Reader. Auf dem Blatt selbst
   * reicht der Griff dort, aber auch ein Klick auf die Werkzeugleiste oder den
   * grauen Rand soll den Text stehen lassen statt ihn offen zu lassen.
   */
  useEffect(() => {
    if (!editor) return;
    function daneben(e: PointerEvent) {
      const ziel = e.target as HTMLElement | null;
      if (ziel?.closest('.pdf-editor__kasten')) return;
      if (ziel?.tagName === 'CANVAS') schloss.current = true;
      abschliessen();
    }
    window.addEventListener('pointerdown', daneben, true);
    return () => window.removeEventListener('pointerdown', daneben, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  /** Index der Textstelle, die gerade im Editor steht — sonst -1. */
  const editorIndex = editor?.index ?? -1;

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

    const pz = (p: Punkt) => ({ x: p.x * skala, y: p.y * skala });

    for (const strich of eigene.striche) {
      if (!strich.punkte.length) continue;
      const breiteStrich = Math.max(1, strich.staerke * skala);
      ctx.strokeStyle = strich.farbe;
      ctx.fillStyle = strich.farbe;
      ctx.lineWidth = breiteStrich;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = strich.art === 'marker' ? 0.35 : 1;

      if (strich.punkte.length === 1) {
        const p = pz(strich.punkte[0]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, breiteStrich / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      /*
       * Weiche Kurve durch die Mittelpunkte: einzelne Linien zwischen den
       * Messpunkten sehen bei schneller Maus wie ein Zickzack aus, eine
       * quadratische Kurve durch die Mittelpunkte wirkt wie ein echter Stift.
       */
      ctx.beginPath();
      const erster = pz(strich.punkte[0]);
      ctx.moveTo(erster.x, erster.y);
      for (let i = 1; i < strich.punkte.length - 1; i++) {
        const a = pz(strich.punkte[i]);
        const b = pz(strich.punkte[i + 1]);
        ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
      const letzter = pz(strich.punkte[strich.punkte.length - 1]);
      ctx.lineTo(letzter.x, letzter.y);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    /*
     * Umriss nur an der Stelle, über der der Zeiger steht: er zeigt, dass sich
     * der Text anfassen, verschieben und an der Kante in der Breite ziehen
     * lässt. Im PDF (Export) taucht er nicht auf — dort steht nur der Text.
     */
    eigene.texte.forEach((t, index) => {
      const { breite: b, hoehe: h, zeilen } = textMasse(t, blattBreite);
      const x = t.x * skala;
      const y = t.y * skala;

      if (index !== editorIndex) {
        ctx.fillStyle = t.farbe;
        ctx.font = schrift(t.groesse * skala);
        ctx.textBaseline = 'top';
        zeilen.forEach((zeile, z) => {
          ctx.fillText(zeile, x, y + z * t.groesse * ZEILENHOEHE * skala);
        });
      }

      if (!darfBearbeiten || editorIndex === index || ueber?.index !== index) return;
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = t.farbe;
      ctx.lineWidth = 1;
      if (werkzeug === 'radierer') {
        // Beim Radieren zeigt eine gestrichelte Linie, was beim Tippen verschwindet.
        ctx.setLineDash([4, 3]);
      }
      ctx.strokeRect(x - 2, y - 2, b * skala + 4, h * skala + 4);
      ctx.restore();
    });
  }, [eigene, breite, hoehe, skala, seite, werkzeug, editorIndex, blattBreite, darfBearbeiten, ueber]);

  /** Mausposition in PDF-Punkten (Ursprung oben links). */
  function punktAus(e: React.PointerEvent<HTMLCanvasElement>): Punkt {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / skala, y: (e.clientY - r.top) / skala };
  }

  /** Textstelle unter dem Punkt, letzte zuerst (liegt oben). */
  function textUnter(p: Punkt): number | null {
    for (let i = eigene.texte.length - 1; i >= 0; i--) {
      if (trifftText(eigene.texte[i], p, blattBreite)) return i;
    }
    return null;
  }

  /** Liegt der Punkt auf dem Griff an der rechten Kante (8 CSS-Pixel breit)? */
  function amRand(p: Punkt, index: number): boolean {
    const t = eigene.texte[index];
    if (!t) return false;
    const { breite: b, hoehe: h } = textMasse(t, blattBreite);
    const griff = 8 / skala;
    return p.x >= t.x + b - griff && p.x <= t.x + b + griff && p.y >= t.y - griff && p.y <= t.y + h + griff;
  }

  /** Radierer: alles wegnehmen, was unter dem Punkt liegt. */
  function radierenBei(p: Punkt, mitVerlauf: boolean) {
    aendere((alt) => {
      const striche = alt.striche.filter(
        (s) =>
          !s.punkte.some(
            (q, i) => i > 0 && abstandZuStrecke(p, s.punkte[i - 1], q) <= s.staerke / 2 + 4,
          ) &&
          !(s.punkte.length === 1 && Math.hypot(p.x - s.punkte[0].x, p.y - s.punkte[0].y) <= s.staerke / 2 + 4),
      );
      const texte = alt.texte.filter((t) => !trifftText(t, p, blattBreite));
      // Nichts getroffen: denselben Stand zurückgeben, dann bleibt der Verlauf sauber.
      if (striche.length === alt.striche.length && texte.length === alt.texte.length) return alt;
      return { striche, texte };
    }, mitVerlauf);
  }

  function oeffneEditor(p: Punkt, index: number | null) {
    const vorhanden = index === null ? null : eigene.texte[index];
    const x = vorhanden ? vorhanden.x : p.x;
    const y = vorhanden ? vorhanden.y : p.y;
    setEditor({
      x,
      y,
      text: vorhanden ? vorhanden.text : '',
      groesse: vorhanden ? vorhanden.groesse : textGroesse,
      farbe: vorhanden ? vorhanden.farbe : farbe,
      index,
      // Eigene Kastenbreite hat Vorrang, sonst der Platz bis zum Blattrand.
      maxBreite: Math.max(MIN_BREITE, Math.min(vorhanden?.breite ?? blattBreite - x - 4, blattBreite - x - 4)),
      start: vorhanden ? vorhanden.text : null,
    });
    schloss.current = false;
    // Cursor ans Ende: Weiterschreiben ist der häufigere Fall als Ersetzen.
    requestAnimationFrame(() => {
      const el = feld.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  /**
   * Tippen schreibt sofort in die Anmerkung — wie im Reader. Damit geht nichts
   * verloren, egal ob danach geklickt, die Seite gewechselt oder gesichert
   * wird; das Abschließen räumt nur noch auf.
   */
  function schreibe(wert: string) {
    if (!editor) return;
    if (editor.index === null) {
      if (!wert.trim()) {
        setEditor({ ...editor, text: wert });
        return;
      }
      merken();
      const index = eigene.texte.length;
      const neu: TextAnmerkung = {
        x: editor.x,
        y: editor.y,
        text: wert,
        groesse: editor.groesse,
        farbe: editor.farbe,
      };
      aendere((alt) => ({ ...alt, texte: [...alt.texte, neu] }), false);
      setEditor({ ...editor, text: wert, index });
      return;
    }
    const i = editor.index;
    aendere(
      (alt) => ({ ...alt, texte: alt.texte.map((t, k) => (k === i ? { ...t, text: wert } : t)) }),
      false,
    );
    setEditor({ ...editor, text: wert });
  }

  /**
   * Bearbeitung beenden: Text übernehmen, leere Stellen entfernen.
   * `verwerfen` stellt den Stand beim Öffnen wieder her.
   *
   * Neu ist der Kasten: beim ersten Abschließen bekommt die Stelle eine
   * Breite, die zu ihrem Text passt. Danach bleibt sie, wie sie ist — auch
   * wenn gezogen wurde.
   */
  function abschliessen(verwerfen = false) {
    const e = editor;
    if (!e) return;
    setEditor(null);
    if (e.index === null) return;
    const i = e.index;
    // Beim Verwerfen einer neuen Stelle bleibt nichts stehen.
    if (verwerfen && e.start === null) {
      aendere((alt) => ({ ...alt, texte: alt.texte.filter((_, k) => k !== i) }), false);
      return;
    }
    const roh = verwerfen ? (e.start ?? '') : e.text.replace(/\s+$/, '');
    const zeilen = roh.split('\n');
    const gemessen = Math.max(0, ...zeilen.map((z) => zeilenBreite(z, e.groesse)));
    aendere((alt) => {
      if (!roh.trim()) return { ...alt, texte: alt.texte.filter((_, k) => k !== i) };
      return {
        ...alt,
        texte: alt.texte.map((t, k) =>
          k === i
            ? {
                ...t,
                text: roh,
                breite: t.breite ?? Math.min(Math.max(MIN_BREITE, blattBreite - t.x - 4), Math.max(MIN_BREITE, gemessen + e.groesse * 0.6)),
              }
            : t,
        ),
      };
    }, false);
  }

  /** Ziehen an der rechten Kante: Breite in PDF-Punkten, der Text bricht neu um. */
  function breiteZiehen(p: Punkt, z: { start: Punkt; b0: number; index: number }) {
    const neu = Math.max(MIN_BREITE, Math.min(blattBreite - eigene.texte[z.index].x - 4, z.b0 + (p.x - z.start.x)));
    aendere(
      (alt) => ({ ...alt, texte: alt.texte.map((t, i) => (i === z.index ? { ...t, breite: neu } : t)) }),
      false,
    );
  }

  function runter(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!darfBearbeiten) return;
    // Der Klick, der den Editor gerade geschlossen hat, gehört nicht dem Blatt.
    if (schloss.current) {
      schloss.current = false;
      return;
    }
    if (editor) return;
    const p = punktAus(e);
    const treffer = textUnter(p);

    if (werkzeug === 'text') {
      /*
       * Text schreibt und räumt auf: Ein Tipp auf eine bestehende Stelle ändert
       * sie (keine zweite Stelle darüber), Ziehen verschiebt sie, Ziehen an der
       * rechten Kante ändert die Breite. Freie Fläche legt eine neue an.
       */
      if (treffer === null) {
        oeffneEditor(p, null);
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      const t = eigene.texte[treffer];
      const art = amRand(p, treffer) ? 'breite' : 'ziehen';
      zug.current = {
        art,
        start: p,
        x0: t.x,
        y0: t.y,
        b0: textMasse(t, blattBreite).breite,
        index: treffer,
        bewegt: false,
      };
      setUeber({ index: treffer, art: art === 'breite' ? 'breite' : 'text' });
      return;
    }

    if (werkzeug === 'radierer') {
      e.currentTarget.setPointerCapture(e.pointerId);
      radiert.current = true;
      radierenBei(p, true);
      return;
    }

    if (werkzeug === 'auswahl') {
      if (treffer === null) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const t = eigene.texte[treffer];
      const art = amRand(p, treffer) ? 'breite' : 'ziehen';
      zug.current = {
        art,
        start: p,
        x0: t.x,
        y0: t.y,
        b0: textMasse(t, blattBreite).breite,
        index: treffer,
        bewegt: false,
      };
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    zeichnet.current = true;
    const neu: Strich = {
      punkte: [p],
      farbe,
      staerke,
      art: werkzeug === 'marker' ? 'marker' : 'stift',
    };
    // Ein Verlaufsschritt für den ganzen Strich, nicht für jeden Messpunkt.
    aendere((alt) => ({ ...alt, striche: [...alt.striche, neu] }));
    strichIndex.current = eigene.striche.length;
  }

  function bewegen(e: React.PointerEvent<HTMLCanvasElement>) {
    const p = punktAus(e);

    if (zug.current) {
      const z = zug.current;
      if (!z.bewegt && Math.hypot(p.x - z.start.x, p.y - z.start.y) * skala < 4) return;
      if (!z.bewegt) {
        // Erst wenn wirklich gezogen wird, ist es eine Bewegung — und ein Schritt im Verlauf.
        z.bewegt = true;
        merken();
      }
      if (z.art === 'breite') {
        breiteZiehen(p, z);
        return;
      }
      aendere((alt) => ({
        ...alt,
        texte: alt.texte.map((t, i) =>
          i === z.index ? { ...t, x: z.x0 + (p.x - z.start.x), y: z.y0 + (p.y - z.start.y) } : t,
        ),
      }), false);
      return;
    }

    if (radiert.current) {
      radierenBei(p, false);
      return;
    }

    if (!zeichnet.current && (werkzeug === 'text' || werkzeug === 'auswahl')) {
      const index = textUnter(p);
      const art = index === null ? null : amRand(p, index) ? 'breite' : 'text';
      setUeber((alt) => {
        if (index === null) return alt === null ? alt : null;
        return alt && alt.index === index && alt.art === art ? alt : { index, art: art as 'text' | 'breite' };
      });
    }

    if (!zeichnet.current || strichIndex.current === null) return;
    const index = strichIndex.current;
    aendere((alt) => {
      const strich = alt.striche[index];
      if (!strich) return alt;
      const letzter = strich.punkte[strich.punkte.length - 1];
      // Zu dichte Punkte kosten nur Speicher und bringen nichts.
      if (letzter && Math.hypot(p.x - letzter.x, p.y - letzter.y) < 0.6) return alt;
      const striche = alt.striche.slice();
      striche[index] = { ...strich, punkte: [...strich.punkte, p] };
      return { ...alt, striche };
    }, false);
  }

  function hoch() {
    if (zug.current) {
      const z = zug.current;
      zug.current = null;
      // Ein Tipp ohne Weg öffnet den Text — auch direkt an der Kante.
      if (!z.bewegt) oeffneEditor({ x: z.x0, y: z.y0 }, z.index);
      return;
    }
    zeichnet.current = false;
    strichIndex.current = null;
    radiert.current = false;
  }

  const zeiger =
    werkzeug === 'stift' || werkzeug === 'marker'
      ? 'crosshair'
      : werkzeug === 'radierer'
        ? 'cell'
        : ueber?.art === 'breite'
          ? 'ew-resize'
          : ueber?.art === 'text'
            ? 'move'
            : werkzeug === 'text'
              ? 'text'
              : 'default';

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
          cursor: zeiger,
          touchAction: werkzeug === 'auswahl' || !darfBearbeiten ? 'auto' : 'none',
          pointerEvents: darfBearbeiten ? 'auto' : 'none',
        }}
        onPointerDown={runter}
        onPointerMove={bewegen}
        onPointerUp={hoch}
        onPointerCancel={hoch}
        onPointerLeave={() => setUeber(null)}
      />

      {editor && (
        <div
          className="pdf-editor__kasten"
          style={{
            left: editor.x * skala,
            top: editor.y * skala,
            maxWidth: Math.max(40, editor.maxBreite * skala),
          }}
        >
          <textarea
            ref={feld}
            className="pdf-editor"
            /*
             * Das Feld ist unsichtbar: nur der Cursor und der getippte Text
             * stehen auf dem Blatt, keine weiße Fläche darüber. Die Breite
             * folgt dem Text und endet spätestens am Blattrand, damit der
             * Umbruch dort sitzt, wo er später im PDF steht.
             */
            style={{
              fontSize: editor.groesse * skala,
              lineHeight: ZEILENHOEHE,
              color: editor.farbe,
              caretColor: editor.farbe,
              width: Math.min(
                Math.max(
                  10,
                  (Math.max(0, ...editor.text.split('\n').map((z) => zeilenBreite(z, editor.groesse))) +
                    editor.groesse * 0.6) *
                    skala,
                ),
                editor.maxBreite * skala,
              ),
            }}
            rows={1}
            value={editor.text}
            spellCheck={false}
            onChange={(e) => schreibe(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                abschliessen();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                abschliessen(true);
              }
            }}
          />
          {/* Nur am Finger nötig: dort gibt es keine Tastatur mit Enter. */}
          <div className="pdf-editor__aktionen">
            <button className="btn btn-primary pdf-editor__knopf" onPointerDown={(e) => e.preventDefault()} onClick={() => abschliessen()}>
              Fertig
            </button>
            <button className="btn btn-ghost pdf-editor__knopf" onPointerDown={(e) => e.preventDefault()} onClick={() => abschliessen(true)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
    </>
  );
}

import { Check, CloudOff, Eraser, Highlighter, Loader2, MousePointer2, Pen, Redo2, Trash2, Type, Undo2 } from 'lucide-react';
import type { Werkzeug } from './PdfZeichnen';

/**
 * Werkzeugleiste über dem PDF-Blatt.
 *
 * Sie liegt bewusst **über** der Seite und nicht als schwebende Leiste darauf:
 * beim Schreiben und Markieren braucht man den unteren Rand des Blattes, und
 * eine Leiste, die mit dem Dokument mitscrollt, ist bei jeder neuen Seite wieder
 * im Weg.
 *
 * Die Farben und Stärken hängen am Werkzeug: Ein Marker in Tinte wäre ein
 * schwarzer Balken, deshalb hat er eigene, helle Töne und eigene Breiten.
 */

export const STIFT_FARBEN = ['#1c1c1e', '#c2255c', '#1f6feb', '#2f9e44', '#e8590c'];
export const MARKER_FARBEN = ['#ffe066', '#b2f2bb', '#ffc9de', '#a5d8ff', '#ffd8a8'];
export const STIFT_STAERKEN = [1.5, 2.5, 4];
export const MARKER_STAERKEN = [10, 16, 24];
export const TEXT_GROESSEN = [9, 12, 16, 22];

export type LeistenProps = {
  werkzeug: Werkzeug;
  setWerkzeug: (w: Werkzeug) => void;
  farbe: string;
  setFarbe: (f: string) => void;
  staerke: number;
  setStaerke: (s: number) => void;
  textGroesse: number;
  setTextGroesse: (g: number) => void;
  zurueck: () => void;
  vor: () => void;
  kannZurueck: boolean;
  kannVor: boolean;
  seiteLeeren: () => void;
  /**
   * Zustand des automatischen Sicherns. Einen Speichern-Knopf gibt es nicht
   * mehr: jede Änderung geht kurz darauf von selbst an den Server.
   */
  zustand: 'gespeichert' | 'speichert' | 'offen';
  /** Erst mit Schreibrecht bedienbar. */
  darfBearbeiten: boolean;
};

const WERKZEUGE: Array<{ id: Werkzeug; name: string; titel: string; Icon: typeof Pen }> = [
  { id: 'auswahl', name: 'Auswahl', titel: 'Textstelle antippen zum Ändern, ziehen zum Verschieben, an der Kante für die Breite', Icon: MousePointer2 },
  { id: 'text', name: 'Text', titel: 'Ins Blatt schreiben; bestehenden Text antippen zum Ändern, ziehen zum Verschieben', Icon: Type },
  { id: 'stift', name: 'Stift', titel: 'Freihand zeichnen', Icon: Pen },
  { id: 'marker', name: 'Marker', titel: 'Text hervorheben', Icon: Highlighter },
  { id: 'radierer', name: 'Radierer', titel: 'Striche und Texte antippen und entfernen', Icon: Eraser },
];

export function PdfWerkzeuge({
  werkzeug,
  setWerkzeug,
  farbe,
  setFarbe,
  staerke,
  setStaerke,
  textGroesse,
  setTextGroesse,
  zurueck,
  vor,
  kannZurueck,
  kannVor,
  seiteLeeren,
  zustand,
  darfBearbeiten,
}: LeistenProps) {
  const marker = werkzeug === 'marker';
  const farben = marker ? MARKER_FARBEN : STIFT_FARBEN;
  const staerken = marker ? MARKER_STAERKEN : STIFT_STAERKEN;

  return (
    <div className="pdf-leiste" role="toolbar" aria-label="PDF bearbeiten">
      <div className="pdf-leiste__rolle">
        <div className="pdf-leiste__gruppe">
          {WERKZEUGE.map(({ id, name, titel, Icon }) => (
            <button
              key={id}
              className="pdf-werkzeug"
              aria-pressed={werkzeug === id}
              aria-label={name}
              onClick={() => setWerkzeug(werkzeug === id ? 'auswahl' : id)}
              title={titel}
              disabled={!darfBearbeiten}
            >
              <Icon />
              <span className="pdf-werkzeug__text">{name}</span>
            </button>
          ))}
        </div>

        <span className="pdf-leiste__trenner" />

        {(werkzeug === 'stift' || werkzeug === 'marker') && (
        <>
            <div className="pdf-leiste__gruppe" role="group" aria-label="Farbe">
              {farben.map((f) => (
                <button
                  key={f}
                  className="pdf-farbe"
                  aria-pressed={farbe === f}
                  aria-label={`Farbe ${f}`}
                  title={`Farbe ${f}`}
                  onClick={() => setFarbe(f)}
                >
                  <span className="pdf-farbe__punkt" style={{ background: f }} />
                </button>
              ))}
            </div>

            <div className="pdf-leiste__gruppe" role="group" aria-label="Strichstärke">
              {staerken.map((s, i) => (
                <button
                  key={s}
                  className="pdf-staerke"
                  aria-pressed={staerke === s}
                  aria-label={`Stärke ${s}`}
                  title={marker ? `Marker ${s} pt` : `Stift ${s} pt`}
                  onClick={() => setStaerke(s)}
                >
                  <span
                    className="pdf-staerke__punkt"
                    style={{ width: (marker ? [7, 12, 17] : [4, 7, 11])[i], height: (marker ? [7, 12, 17] : [4, 7, 11])[i] }}
                  />
                </button>
              ))}
            </div>
          </>
        )}

        {werkzeug === 'text' && (
          <div className="pdf-leiste__gruppe" role="group" aria-label="Schriftgröße">
            {TEXT_GROESSEN.map((g) => (
              <button
                key={g}
                className="pdf-werkzeug"
                aria-pressed={textGroesse === g}
                title={`Schrift ${g} pt`}
                onClick={() => setTextGroesse(g)}
              >
                <span style={{ fontSize: Math.min(16, 8 + g / 3), lineHeight: 1 }}>{g}</span>
              </button>
            ))}
          </div>
        )}

        {(werkzeug === 'stift' || werkzeug === 'marker' || werkzeug === 'text') && (
          <div className="pdf-leiste__gruppe" role="group" aria-label="Schreibfarbe">
            {STIFT_FARBEN.map((f) => (
              <button
                key={f}
                className="pdf-farbe"
                aria-pressed={farbe === f}
                aria-label={`Farbe ${f}`}
                title={`Farbe ${f}`}
                onClick={() => setFarbe(f)}
              >
                <span className="pdf-farbe__punkt" style={{ background: f }} />
              </button>
            ))}
          </div>
        )}

        <span className="pdf-leiste__trenner" />

        <div className="pdf-leiste__gruppe">
          <button
            className="pdf-werkzeug"
            onClick={zurueck}
            disabled={!kannZurueck || !darfBearbeiten}
            title="Rückgängig (Strg+Z)"
            aria-label="Rückgängig"
          >
            <Undo2 />
          </button>
          <button
            className="pdf-werkzeug"
            onClick={vor}
            disabled={!kannVor || !darfBearbeiten}
            title="Wiederholen (Strg+Shift+Z)"
            aria-label="Wiederholen"
          >
            <Redo2 />
          </button>
          <button
            className="pdf-werkzeug"
            onClick={seiteLeeren}
            disabled={!darfBearbeiten}
            title="Alle Anmerkungen dieser Seite entfernen"
            aria-label="Seite leeren"
          >
            <Trash2 />
          </button>
        </div>
      </div>

      <p className="pdf-leiste__stand" aria-live="polite">
        {zustand === 'speichert' ? (
          <>
            <Loader2 className="animate-spin" />
            <span>speichert …</span>
          </>
        ) : zustand === 'gespeichert' ? (
          <>
            <Check />
            <span>gespeichert</span>
          </>
        ) : (
          <>
            <CloudOff />
            <span>nicht gespeichert</span>
          </>
        )}
      </p>
    </div>
  );
}

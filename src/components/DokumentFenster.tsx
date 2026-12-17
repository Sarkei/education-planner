import { useEffect, type ReactNode } from 'react';

/**
 * Schwebendes Fenster für Dokumente, die die Hauptansicht nicht belegen sollen
 * (PDF).
 *
 * Am Rechner steht es als Fenster über der Ordnerliste, auf dem Handy füllt es
 * den Bildschirm (die Ordnerliste darunter wäre dort ohnehin unbrauchbar
 * schmal). Geschlossen wird über den Kopf des Dokuments (X) oder Escape.
 *
 * Ein Klick neben das Fenster schließt es bewusst nicht: beim Arbeiten mit
 * Textfeldern und Stiften im PDF landet ein Klick schnell daneben.
 */
export function DokumentFenster({
  titel,
  onSchliessen,
  children,
}: {
  titel: string;
  onSchliessen: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      onSchliessen();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSchliessen]);

  return (
    <div className="fenster-huelle" role="presentation">
      <div className="fenster" role="dialog" aria-modal="false" aria-label={titel}>
        <div className="fenster__inhalt">{children}</div>
      </div>
    </div>
  );
}

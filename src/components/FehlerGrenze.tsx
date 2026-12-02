import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';

/**
 * Fängt Ausnahmen aus einem Teilbaum ab.
 *
 * Ohne diese Grenze reißt ein einzelner Fehler in einer Anzeige-Komponente die
 * ganze React-Anwendung ab: Der Inhalt wird aus dem DOM entfernt und übrig
 * bleibt eine leere Seite — bei dunklem Hintergrund sieht das aus wie ein
 * schwarzer Bildschirm, ohne Hinweis und ohne Weg zurück.
 *
 * Hier bleibt der Rahmen stehen, die betroffene Fläche zeigt eine Meldung mit
 * „Nochmal versuchen", und die Ursache steht in der Browser-Konsole.
 */
type Props = { children: ReactNode; titel?: string };
type State = { fehler: Error | null };

export class FehlerGrenze extends Component<Props, State> {
  state: State = { fehler: null };

  static getDerivedStateFromError(fehler: Error): State {
    return { fehler };
  }

  componentDidCatch(fehler: Error, info: ErrorInfo): void {
    console.error('[Anzeige]', fehler, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.fehler) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <ShieldAlert className="h-6 w-6 text-[var(--danger)]" />
        <p className="text-sm font-medium">{this.props.titel ?? 'Diese Ansicht konnte nicht angezeigt werden.'}</p>
        <p className="max-w-md text-[12px] text-muted">
          Die Meldung liegt in der Browser-Konsole. Andere Bereiche der App funktionieren weiter.
        </p>
        <p className="max-w-md break-words text-[11px] text-[var(--danger)]">{this.state.fehler.message}</p>
        <button className="btn btn-ghost text-xs" onClick={() => this.setState({ fehler: null })}>
          Nochmal versuchen
        </button>
      </div>
    );
  }
}

import { useEffect, useState, type ReactNode } from 'react';
import { AuthProvider, useAuth } from './lib/auth';
import { LoginPage } from './pages/LoginPage';
import { FilesPage } from './pages/FilesPage';
import { AdminPage } from './pages/AdminPage';
import { TrashPage } from './pages/TrashPage';
import { SearchPage } from './pages/SearchPage';
import { BenachrichtigungenPage } from './pages/BenachrichtigungenPage';
import { KalenderPage } from './pages/KalenderPage';
import { NotenPage } from './pages/NotenPage';
import { ChatPage } from './pages/ChatPage';
import { AblagePage } from './pages/AblagePage';
import { EinstellungenPage } from './pages/EinstellungenPage';
import { BerichtsheftPage } from './pages/BerichtsheftPage';
import { SyncPage } from './pages/SyncPage';
import { FehlerGrenze } from './components/FehlerGrenze';

function useHashRoute(): string {
  const [route, setRoute] = useState(() => location.hash || '#/files');
  useEffect(() => {
    const onChange = () => setRoute(location.hash || '#/files');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

function Router() {
  const route = useHashRoute();
  const { user, loading } = useAuth();

  /**
   * Jede Seite bekommt eine eigene Fehlergrenze, damit ein Fehler in einer
   * Ansicht nicht die ganze App leert (schwarzer Bildschirm ohne Hinweis).
   */
  const umrahmt = (seite: ReactNode) => <FehlerGrenze>{seite}</FehlerGrenze>;

  if (loading) {
    return <div className="flex h-full items-center justify-center text-sm text-muted">Lädt …</div>;
  }
  if (!user) return <LoginPage />;

  // Datei öffnen läuft über die zweispaltige Dateien-Ansicht (Baum links, Dokument rechts).
  // #/edit/<id> bleibt gültig, damit alte Links und Lesezeichen weiter funktionieren.
  if (route.startsWith('#/edit/')) return umrahmt(<FilesPage />);
  if (route.startsWith('#/kalender')) return umrahmt(<KalenderPage />);
  if (route.startsWith('#/noten')) return umrahmt(<NotenPage />);
  if (route.startsWith('#/berichtsheft')) return umrahmt(<BerichtsheftPage />);
  if (route.startsWith('#/chat')) return umrahmt(<ChatPage />);
  if (route.startsWith('#/ablage')) return umrahmt(<AblagePage />);
  if (route.startsWith('#/sync') && user.nas) return umrahmt(<SyncPage />);
  if (route.startsWith('#/einstellungen')) return umrahmt(<EinstellungenPage />);
  if (route.startsWith('#/search')) return umrahmt(<SearchPage />);
  if (route.startsWith('#/trash')) return umrahmt(<TrashPage />);
  if (route.startsWith('#/benachrichtigungen')) return umrahmt(<BenachrichtigungenPage />);
  if (route.startsWith('#/users')) return umrahmt(<AdminPage />);
  return umrahmt(<FilesPage />);
}

export function App() {
  useEffect(() => {
    const stored = localStorage.getItem('eduplanner.theme');
    document.documentElement.setAttribute('data-theme', stored === 'dark' ? 'dark' : 'light');
  }, []);

  return (
    <AuthProvider>
      <Router />
    </AuthProvider>
  );
}

export function navigate(hash: string): void {
  if (location.hash === hash) return;
  location.hash = hash;
}

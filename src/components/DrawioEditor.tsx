import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { api, getToken } from '../lib/api';

/**
 * Diagramm-Editor für `.drawio`-Dateien.
 *
 * Der Zeichnungsinhalt einer .drawio-Datei ist XML. Vorher ließ sich das nur
 * als Text bearbeiten — ohne Fläche also. Hier läuft der echte draw.io-Editor
 * in einem Rahmen und tauscht den Inhalt über Nachrichten mit der App aus:
 * `init` → Inhalt laden, `autosave`/`save` → zurückschreiben, `exit` → schließen.
 *
 * Die Adresse kommt vom Server (`/api/diagramm`), damit derselbe Bau sowohl mit
 * dem öffentlichen diagrams.net als auch mit einem eigenen Container läuft
 * (`DRAWIO_URL`).
 */
export function DrawioEditor({
  nodeId,
  name,
  darfBearbeiten,
  onClose,
}: {
  nodeId: string;
  name: string;
  darfBearbeiten: boolean;
  onClose?: () => void;
}) {
  const rahmen = useRef<HTMLIFrameElement | null>(null);
  const [basis, setBasis] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [zustand, setZustand] = useState<'laedt' | 'gespeichert' | 'speichert' | 'offen'>('laedt');
  /** Zuletzt gesicherter Inhalt — verhindert unnötige Schreibvorgänge. */
  const gesichert = useRef<string>('');
  const offen = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const bereit = useRef(false);
  /** Datei gelesen? Der Rahmen meldet sich oft vorher mit `init`. */
  const inhaltDa = useRef(false);

  // Editoradresse holen
  useEffect(() => {
    let abgebrochen = false;
    void api<{ url: string }>('/diagramm')
      .then((d) => {
        if (!abgebrochen) setBasis(d.url);
      })
      .catch((e) => {
        if (!abgebrochen) setFehler(e instanceof Error ? e.message : 'Diagramm-Editor nicht erreichbar.');
      });
    return () => {
      abgebrochen = true;
    };
  }, []);

  // Inhalt der Datei laden
  useEffect(() => {
    let abgebrochen = false;
    gesichert.current = '';
    offen.current = null;
    bereit.current = false;
    inhaltDa.current = false;
    setZustand('laedt');
    void (async () => {
      try {
        const antwort = await fetch(`/api/search/preview/${nodeId}`, {
          headers: { Authorization: `Bearer ${getToken() ?? ''}` },
        });
        const inhalt = await antwort.text();
        if (abgebrochen) return;
        gesichert.current = inhalt;
        inhaltDa.current = true;
        // Kam `init` schon vorher, wird der Inhalt jetzt nachgereicht.
        if (bereit.current) ladeInhalt();
      } catch {
        if (!abgebrochen) setFehler('Datei konnte nicht geladen werden.');
      }
    })();
    return () => {
      abgebrochen = true;
    };
  }, [nodeId]);

  /** Datei in den Editor laden — erst wenn beides da ist: Rahmen und Inhalt. */
  function ladeInhalt() {
    if (!bereit.current || !inhaltDa.current) return;
    sende({ action: 'load', xml: gesichert.current || undefined, autosave: 1, title: name });
    setZustand('gespeichert');
  }

  /** Nachricht an den Editor; ohne Zielherkunft geht sie ins Leere. */
  function sende(nachricht: Record<string, unknown>) {
    const ziel = rahmen.current?.contentWindow;
    if (!ziel || !basis) return;
    ziel.postMessage(JSON.stringify(nachricht), new URL(basis).origin);
  }

  /** Inhalt sichern; leere Änderungen und Wiederholungen werden übersprungen. */
  async function sichere(xml: string) {
    if (!darfBearbeiten || !xml || xml === gesichert.current) {
      offen.current = null;
      setZustand('gespeichert');
      return;
    }
    setZustand('speichert');
    try {
      await api(`/uploads/text/${nodeId}`, { method: 'PUT', body: { content: xml } });
      gesichert.current = xml;
      offen.current = null;
      setZustand('gespeichert');
    } catch (e) {
      setZustand('offen');
      setFehler(e instanceof Error ? e.message : 'Diagramm konnte nicht gesichert werden.');
    }
  }

  function spaeterSichern(xml: string) {
    offen.current = xml;
    setZustand('offen');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (offen.current) void sichere(offen.current);
    }, 1_500);
  }

  // Nachrichten des Rahmens
  useEffect(() => {
    if (!basis) return;
    const herkunft = new URL(basis).origin;

    function nachricht(e: MessageEvent) {
      if (e.origin !== herkunft) return;
      let daten: { event?: string; xml?: string } | null = null;
      try {
        daten = typeof e.data === 'string' ? JSON.parse(e.data) : (e.data as { event?: string; xml?: string });
      } catch {
        return;
      }
      if (!daten || typeof daten.event !== 'string') return;

      if (daten.event === 'init') {
        bereit.current = true;
        ladeInhalt();
        return;
      }
      if (daten.event === 'autosave' && typeof daten.xml === 'string') {
        spaeterSichern(daten.xml);
        return;
      }
      if (daten.event === 'save' && typeof daten.xml === 'string') {
        if (timer.current) window.clearTimeout(timer.current);
        void sichere(daten.xml);
        return;
      }
      if (daten.event === 'exit') {
        if (offen.current) void sichere(offen.current);
        onClose?.();
      }
    }

    window.addEventListener('message', nachricht);
    return () => window.removeEventListener('message', nachricht);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basis, nodeId, name, darfBearbeiten]);

  // Beim Verlassen noch sichern
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
      if (offen.current) void sichere(offen.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodeId],
  );

  if (fehler) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <AlertTriangle className="h-5 w-5 text-[var(--danger)]" />
        <p className="max-w-md text-[12.5px] font-medium text-[var(--danger)]">{fehler}</p>
        <p className="max-w-md text-[11px] text-muted">
          Ohne erreichbaren Editor bleibt die Datei als XML-Text bearbeitbar und lässt sich herunterladen.
        </p>
      </div>
    );
  }

  if (!basis) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Diagramm-Editor wird geladen …
      </div>
    );
  }

  const adresse = `${basis}/?embed=1&proto=json&spin=1&libraries=1&lang=de&saveAndExit=1&noSaveBtn=0${
    darfBearbeiten ? '' : '&chrome=0'
  }`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <iframe
        ref={rahmen}
        src={adresse}
        title={`Diagramm ${name}`}
        className="min-h-0 flex-1 border-0 bg-[var(--surface)]"
        allow="clipboard-read; clipboard-write"
      />
      <p className="flex items-center gap-1.5 border-t border-[var(--line)] px-3 py-1 text-[10.5px] text-muted">
        {zustand === 'speichert' ? (
          <>
            <Loader2 className="h-3 w-3 animate-spin" /> wird gespeichert …
          </>
        ) : (
          <>
            <Check className="h-3 w-3 text-[var(--accent)]" /> automatisch gesichert
          </>
        )}
      </p>
    </div>
  );
}

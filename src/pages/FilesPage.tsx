import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Folder,
  FolderOpen,
  FolderUp,
  FileText,
  HardDrive,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Columns2,
  Download,
  ExternalLink,
  FilePlus,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Scissors,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, getToken } from '../lib/api';
import { navigate } from '../App';
import { Tree } from '../components/Tree';
import { Modal } from '../components/Modal';
import { ShareDialog } from '../components/ShareDialog';
import { Shell } from '../components/Shell';
import { ContextMenu, type MenuEntry } from '../components/ContextMenu';
import { CreateFileDialog } from '../components/CreateFileDialog';
import { DokumentFenster } from '../components/DokumentFenster';
import { EditorPane } from '../components/EditorPane';
import { AssistentChat, AssistentKnopf } from '../components/AssistentChat';
import { OrdnerUpload } from '../components/OrdnerUpload';
import type { NodeItem } from '../lib/types';
import { useAuth } from '../lib/auth';
import { ladeAnsicht, merkeAnsicht } from '../lib/zustand';
import { SyncBereich } from '../components/SyncBereich';
import {
  alsKnoten,
  istNas,
  nasDateiAnlegen,
  nasHerunterladen,
  nasHochladen,
  nasId,
  nasInhalt,
  nasLoeschen,
  nasOrdnerAnlegen,
  nasPfad,
  nasVerschieben,
  type NasEintrag,
} from '../lib/nas';

const CHUNK = 8 * 1024 * 1024;

/** Schlüssel für den gemerkten Zustand — überlebt das Neuladen. */
const LS_EXPANDED = 'eduplanner.tree.expanded';
const LS_SELECTED = 'eduplanner.tree.selected';
const LS_SIDEBAR = 'eduplanner.tree.sidebar';

function readExpanded(): Set<string> {
  try {
    const raw = localStorage.getItem(LS_EXPANDED);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Datei-ID aus dem Hash (#/edit/<id> oder #/datei/<id>). */
function idFromHash(): string | null {
  const match = location.hash.match(/^#\/(?:edit|datei)\/([^/?#]+)/);
  return match ? match[1] : null;
}

/**
 * PDF erkennen — am Namen, weil `special` bei eigenen Dateien nur die
 * Sammelablage markiert; Einträge aus dem Sync tragen dort ihre Art.
 */
function istPdfKnoten(node: NodeItem | null): boolean {
  if (!node || node.kind !== 'file') return false;
  return node.special === 'pdf' || /\.pdf$/i.test(node.name);
}

export function FilesPage() {
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(() => localStorage.getItem(LS_SELECTED) || null);
  const [openFileId, setOpenFileId] = useState<string | null>(() => idFromHash());
  /** Offene Dokumente als Reiter — wie im Editor, inklusive Schließen. */
  const [tabs, setTabs] = useState<Array<{ id: string; name: string }>>([]);
  /** Splitscreen: zwei Dokumente nebeneinander, ab 768 px sichtbar. */
  const [split, setSplit] = useState(false);
  const [zweite, setZweite] = useState<string | null>(null);
  const [fokus, setFokus] = useState<'links' | 'rechts'>('links');
  const [expanded, setExpanded] = useState<Set<string>>(readExpanded);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => localStorage.getItem(LS_SIDEBAR) !== 'closed');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatOffen, setChatOffen] = useState<boolean>(() => localStorage.getItem('eduplanner.chat') === 'offen');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  /** Ordner-Upload-Dialog (Rechner oder Google Drive). */
  const [ordnerUpload, setOrdnerUpload] = useState(false);
  /** Mobil: alle Anlege- und Upload-Wege hinter einem Plus, statt sie im Baum zu verstecken. */
  const [aktionenOffen, setAktionenOffen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [shareNode, setShareNode] = useState<NodeItem | null>(null);
  const [renaming, setRenaming] = useState<NodeItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [uploads, setUploads] = useState<Array<{ name: string; percent: number }>>([]);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; node: NodeItem | null } | null>(null);
  /** Zähler: erhöht sich, wenn der Assistent die offene Datei geändert hat. */
  const [stand, setStand] = useState(0);
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'cut'; node: NodeItem } | null>(null);
  const [fileDialog, setFileDialog] = useState<{ parentId: string | null; parentName: string } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const { user } = useAuth();
  /** Einträge des Sync-Ordners — sie liegen im selben Baum wie die eigenen Dateien. */
  const [nasKnoten, setNasKnoten] = useState<NodeItem[]>([]);
  const [nasGeladen, setNasGeladen] = useState<Set<string>>(new Set());
  /** Aus dem Baum angeklickte Datei aus dem Sync; der Bereich öffnet sie. */
  const [nasStart, setNasStart] = useState<NasEintrag | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ nodes: NodeItem[] }>('/nodes/tree');
      setNodes(data.nodes);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Liste konnte nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Inhalt eines Sync-Ordners holen. Geladen wird erst beim Aufklappen: der
   * Ordner kann groß sein und liegt auf einem anderen Dateisystem als die Ablage.
   */
  const ladeNas = useCallback(async (pfad: string) => {
    try {
      const kinder = await nasInhalt(pfad);
      // Ersetzt wird der Zweig unter genau diesem Ordner; die oberste Ebene
      // hängt an `null` und bleibt beim Laden eines Unterordners stehen.
      const eltern = pfad ? nasId(pfad) : null;
      setNasKnoten((alt) => [...alt.filter((n) => (n.parentId ?? null) !== eltern), ...kinder]);
      setNasGeladen((alt) => new Set(alt).add(pfad));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Der Sync-Ordner ließ sich nicht lesen.');
    }
  }, []);

  useEffect(() => {
    if (user?.nas) void ladeNas('');
  }, [user?.nas, ladeNas]);

  /*
   * Aufgeklappte Ordner des Sync-Baums nachladen. Nach dem Wiederherstellen der
   * Ansicht stehen Ebenen offen, deren Inhalt dieses Gerät noch nicht kennt —
   * ohne Nachladen bliebe der Zweig leer.
   */
  useEffect(() => {
    if (!user?.nas) return;
    for (const id of expanded) {
      if (!istNas(id)) continue;
      const pfad = nasPfad(id);
      if (!nasGeladen.has(pfad)) void ladeNas(pfad);
    }
  }, [expanded, user?.nas, nasGeladen, ladeNas]);

  // Hash-Route folgen (Zurück-Taste, Direktlink)
  useEffect(() => {
    const onHash = () => setOpenFileId(idFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Zustand sichern: aufgeklappte Ordner, Auswahl, ein-/ausgeklappte Spalte
  useEffect(() => {
    localStorage.setItem(LS_EXPANDED, JSON.stringify([...expanded]));
  }, [expanded]);
  useEffect(() => {
    if (selectedFolder) localStorage.setItem(LS_SELECTED, selectedFolder);
    else localStorage.removeItem(LS_SELECTED);
  }, [selectedFolder]);
  /*
   * Eine gemerkte Auswahl aus der Ablage zeigt auf einen Ordner, den diese
   * Seite nicht mehr kennt: seit 3.4.2 steht hier nur der Sync-Ordner. Ohne
   * das Zurücksetzen bliebe ein Altbestands-Ordner samt Inhalt stehen.
   */
  useEffect(() => {
    if (user?.nas && selectedFolder && !istNas(selectedFolder)) setSelectedFolder(null);
  }, [user?.nas, selectedFolder]);
  useEffect(() => {
    localStorage.setItem(LS_SIDEBAR, sidebarOpen ? 'open' : 'closed');
  }, [sidebarOpen]);
  useEffect(() => {
    localStorage.setItem('eduplanner.chat', chatOffen ? 'offen' : 'zu');
  }, [chatOffen]);

  // Beim ersten Laden den Pfad zur gemerkten Auswahl aufklappen
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !nodes.length) return;
    restored.current = true;
    const target = openFileId ?? selectedFolder;
    if (!target) return;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const next = new Set(expanded);
    let current = byId.get(target) ?? null;
    let guard = 0;
    while (current?.parentId && guard++ < 50) {
      next.add(current.parentId);
      current = byId.get(current.parentId) ?? null;
    }
    if (next.size !== expanded.size) setExpanded(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  /**
   * Ansicht dieses Kontos vom Server: Baum, gewählter Ordner und offene
   * Dokumente. So zeigt das Handy dieselben Ebenen und Dokumente wie der
   * Laptop, an dem die Arbeit begonnen hat.
   *
   * Ein Dokument-Link im Hash hat Vorrang — der stammt aus einem Klick.
   * `zustandBereit` verhindert, dass die noch leere Anfangsansicht den
   * gespeicherten Stand überschreibt, bevor er ankommt.
   */
  const zustandBereit = useRef(false);
  useEffect(() => {
    let abgebrochen = false;
    void ladeAnsicht()
      .then((gespeichert) => {
        if (abgebrochen || !gespeichert) return;
        setExpanded(new Set(gespeichert.expanded));
        setSelectedFolder(gespeichert.ordner);
        setTabs(gespeichert.reiter);
        setOpenFileId(idFromHash() ?? gespeichert.aktiv);
        setZweite(gespeichert.zweite);
        setSplit(gespeichert.split && Boolean(gespeichert.zweite));
        setSidebarOpen(gespeichert.seite);
        setChatOffen(gespeichert.chat);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!abgebrochen) zustandBereit.current = true;
      });
    return () => {
      abgebrochen = true;
    };
  }, []);

  // Jede Änderung an der Ansicht kurz danach sichern (entprellt, siehe lib/zustand).
  useEffect(() => {
    if (!zustandBereit.current) return;
    merkeAnsicht({
      expanded: [...expanded],
      ordner: selectedFolder,
      reiter: tabs,
      aktiv: openFileId,
      split,
      zweite,
      seite: sidebarOpen,
      chat: chatOffen,
    });
  }, [expanded, selectedFolder, tabs, openFileId, split, zweite, sidebarOpen, chatOffen]);

  // Tastaturkürzel wie im Explorer
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key === 'v' && clipboard) {
        event.preventDefault();
        void paste();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipboard, selectedFolder]);

  const openFile = useMemo(
    () => (openFileId ? nodes.find((n) => n.id === openFileId) ?? null : null),
    [nodes, openFileId],
  );

  // Jede geöffnete Datei bekommt einen Reiter; Namen folgen Umbenennungen.
  useEffect(() => {
    if (!openFile) return;
    setTabs((alt) => {
      if (alt.some((t) => t.id === openFile.id && t.name === openFile.name)) return alt;
      return alt.some((t) => t.id === openFile.id)
        ? alt.map((t) => (t.id === openFile.id ? { ...t, name: openFile.name } : t))
        : [...alt, { id: openFile.id, name: openFile.name }];
    });
  }, [openFile]);

  /** PDF an der Kennung erkennen — für Reiter und Splitscreen. */
  const istPdfId = useCallback(
    (id: string | null) => istPdfKnoten(id ? nodes.find((n) => n.id === id) ?? null : null),
    [nodes],
  );

  /**
   * Ein PDF belegt die Hauptansicht nicht mehr: es öffnet ein Fenster über der
   * Ordnerliste. Alles andere (Word, Excel, Text, Diagramm) bleibt im Editor.
   */
  const pdfAktiv = istPdfKnoten(openFile);
  const editorOffen = Boolean(openFileId) && !pdfAktiv;

  /** Baumknoten inklusive der Einträge aus dem Sync — Pfadleiste und Auswahl brauchen beides. */
  const alleKnoten = useMemo(
    () => (user?.nas ? [...nodes, ...nasKnoten] : nodes),
    [nodes, nasKnoten, user?.nas],
  );

  const breadcrumb = useMemo(() => {
    const anchor = openFile ?? alleKnoten.find((n) => n.id === selectedFolder) ?? null;
    const path: NodeItem[] = [];
    let current: NodeItem | null = anchor;
    let guard = 0;
    while (current && guard++ < 50) {
      path.unshift(current);
      current = current.parentId ? alleKnoten.find((n) => n.id === current?.parentId) ?? null : null;
    }
    return path;
  }, [alleKnoten, selectedFolder, openFile]);

  const currentTitle = breadcrumb.length ? breadcrumb[breadcrumb.length - 1].name : 'Alle Dateien';
  /** Zielordner für neue Dateien: der Ordner der offenen Datei, sonst die Baumauswahl. */
  const folderForNew = openFile?.parentId ?? selectedFolder;

  /**
   * Landet „Neue Datei" im Sync? In einem Sync-Ordner ja — und in der Wurzel,
   * sobald das NAS-Konto angemeldet ist, denn dort steht nur der Sync-Ordner.
   */
  const zielIstSync = (ziel: string | null): boolean =>
    istNas(ziel) || (Boolean(user?.nas) && ziel === null);

  /**
   * Was direkt im gewählten Ordner liegt. Ohne diese Liste zeigte die Ansicht
   * bei einem Ordner nur den Namen — der Eindruck „nur Ordner, keine Dateien"
   * entstand genau dadurch.
   */
  const inhalt = useMemo(() => {
    // Die Seite zeigt den Sync-Ordner 1:1; die eigene Ablage steht nicht mehr
    // im Baum. In einem Sync-Ordner führt der Sync-Bereich die Liste.
    const quelle = user?.nas ? nasKnoten : nodes;
    const kinder = quelle.filter((n) => (n.parentId ?? null) === (selectedFolder ?? null));
    return {
      ordner: kinder
        .filter((n) => n.kind === 'folder')
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
      dateien: kinder
        .filter((n) => n.kind === 'file')
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    };
  }, [nodes, nasKnoten, selectedFolder, user?.nas]);

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Ordner über den Pfad oben anspringen; im Baum klappt er mit auf. */
  function waehleOrdner(node: NodeItem) {
    setSelectedFolder(node.id);
    setOpenFileId(null);
    navigate('#/files');
    setExpanded((prev) => new Set(prev).add(node.id));
    setDrawerOpen(false);
  }

  /** Im Sync-Ordner einen Pfad anspringen — aus Pfadleiste oder aus dem Bereich. */
  function nasGehe(pfad: string) {
    setSelectedFolder(nasId(pfad));
    setExpanded((prev) => new Set(prev).add(nasId(pfad)));
  }

  function openNode(node: NodeItem) {
    // Aus dem Sync: Ordner öffnen den Bereich, Dateien darin den Betrachter.
    if (istNas(node.id)) {
      const pfad = nasPfad(node.id);
      setOpenFileId(null);
      if (node.kind === 'folder') {
        setSelectedFolder(node.id);
        setNasStart(null);
        setExpanded((prev) => new Set(prev).add(node.id));
        setDrawerOpen(false);
        return;
      }
      const eltern = pfad.includes('/') ? pfad.slice(0, pfad.lastIndexOf('/')) : '';
      setSelectedFolder(nasId(eltern));
      setNasStart({
        pfad,
        name: node.name,
        typ: 'datei',
        groesse: node.size,
        geaendert: node.updatedAt,
        art: node.special ?? 'sonstig',
      });
      setDrawerOpen(false);
      return;
    }
    if (node.kind === 'folder') {
      /*
       * Ein Ordnerklick führt immer zur Liste seiner Dateien — auch wenn gerade
       * ein Dokument offen ist. Vorher blieb die Hauptansicht beim Dokument
       * stehen und der Klick im Baum schien wirkungslos.
       */
      setSelectedFolder(node.id);
      setOpenFileId(null);
      navigate('#/files');
      setExpanded((prev) => new Set(prev).add(node.id));
      setDrawerOpen(false);
      return;
    }
    setSelectedFolder(node.parentId ?? null);
    if (split && fokus === 'rechts' && !istPdfKnoten(node)) {
      setZweite(node.id);
    } else {
      // PDFs liegen im eigenen Fenster; ein Splitscreen daneben wäre doppelt.
      if (istPdfKnoten(node)) {
        setSplit(false);
        setZweite(null);
      }
      setOpenFileId(node.id);
      navigate(`#/datei/${node.id}`);
    }
    setTabs((alt) => (alt.some((t) => t.id === node.id) ? alt : [...alt, { id: node.id, name: node.name }]));
    setDrawerOpen(false);
  }

  /** Reiter schließen; der nächste links davon wird aktiv. */
  function tabSchliessen(id: string) {
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    if (zweite === id) setZweite(null);
    if (openFileId === id) {
      const naechste = rest.length ? rest[rest.length - 1].id : null;
      setOpenFileId(naechste);
      if (!naechste) {
        setSplit(false);
        navigate('#/files');
      } else {
        navigate(`#/datei/${naechste}`);
      }
    }
  }

  function reiteWaehlen(id: string) {
    // PDFs öffnen ein Fenster; an den Splitscreen kommen nur bearbeitbare Dokumente.
    if (split && fokus === 'rechts' && !istPdfId(id)) {
      setZweite(id);
    } else {
      if (istPdfId(id)) {
        setSplit(false);
        setZweite(null);
      }
      setOpenFileId(id);
      navigate(`#/datei/${id}`);
    }
  }

  /** Splitscreen ein- oder ausschalten; beim Einschalten ein zweites Dokument wählen. */
  function splitUmschalten() {
    if (split) {
      setSplit(false);
      setZweite(null);
      setFokus('links');
      return;
    }
    const anderes = tabs.find((t) => t.id !== openFileId && !istPdfId(t.id));
    if (!anderes) return;
    setZweite(anderes.id);
    setFokus('rechts');
    setSplit(true);
  }

  async function moveNode(dragId: string, targetId: string | null) {
    if (istNas(dragId) || istNas(targetId)) {
      if (!istNas(dragId) || !istNas(targetId)) {
        setError('Zwischen Ablage und Sync-Ordner wird nicht verschoben — das sind zwei getrennte Orte.');
        return;
      }
      const von = nasPfad(dragId);
      const name = von.split('/').pop() ?? '';
      const ziel = nasPfad(targetId!);
      if (von === (ziel ? `${ziel}/${name}` : name)) return;
      try {
        await nasVerschieben(von, ziel ? `${ziel}/${name}` : name);
        await ladeNas(ziel);
        await ladeNas(von.includes('/') ? von.slice(0, von.lastIndexOf('/')) : '');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Verschieben fehlgeschlagen.');
      }
      return;
    }
    try {
      await api(`/nodes/${dragId}`, { method: 'PATCH', body: { parentId: targetId } });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verschieben fehlgeschlagen.');
    }
  }

  async function createFolder() {
    const name = folderName.trim();
    if (!name) return;
    if (istNas(folderForNew)) {
      const eltern = nasPfad(folderForNew);
      try {
        await nasOrdnerAnlegen(eltern ? `${eltern}/${name}` : name);
        setNewFolderOpen(false);
        setFolderName('');
        await ladeNas(eltern);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Ordner konnte nicht angelegt werden.');
      }
      return;
    }
    try {
      await api('/nodes/folder', { body: { parentId: folderForNew, name } });
      setNewFolderOpen(false);
      setFolderName('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ordner konnte nicht angelegt werden.');
    }
  }

  /**
   * Neue Datei anlegen. In der Ablage mit Vorlage, im Sync nur als Textdatei —
   * die Office-Vorlagen des Servers gibt es dort nicht.
   */
  function neueDatei(ziel: string | null = folderForNew, name: string = currentTitle) {
    setFileDialog({ parentId: ziel, parentName: name });
  }

  /** Leere Textdatei im Sync anlegen und gleich öffnen. */
  async function dateiImSyncAnlegen(vollerName: string) {
    const eltern = istNas(folderForNew) ? nasPfad(folderForNew) : '';
    const ziel = eltern ? `${eltern}/${vollerName}` : vollerName;
    await nasDateiAnlegen(ziel);
    await ladeNas(eltern);
    openNode(
      alsKnoten({
        pfad: ziel,
        name: vollerName,
        typ: 'datei',
        groesse: 0,
        geaendert: new Date().toISOString(),
        art: 'text',
      }),
    );
  }

  async function rename() {
    if (!renaming) return;
    if (istNas(renaming.id)) {
      const von = nasPfad(renaming.id);
      const eltern = von.includes('/') ? von.slice(0, von.lastIndexOf('/')) : '';
      const neu = renameValue.trim();
      if (!neu || neu === renaming.name) {
        setRenaming(null);
        return;
      }
      try {
        await nasVerschieben(von, eltern ? `${eltern}/${neu}` : neu);
        setRenaming(null);
        await ladeNas(eltern);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Umbenennen fehlgeschlagen.');
      }
      return;
    }
    try {
      await api(`/nodes/${renaming.id}`, { method: 'PATCH', body: { name: renameValue.trim() } });
      setRenaming(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Umbenennen fehlgeschlagen.');
    }
  }

  async function remove(node: NodeItem) {
    if (!confirm(`„${node.name}“ in den Papierkorb legen?`)) return;
    try {
      if (istNas(node.id)) {
        const pfad = nasPfad(node.id);
        const eltern = pfad.includes('/') ? pfad.slice(0, pfad.lastIndexOf('/')) : '';
        await nasLoeschen(pfad);
        setNasStart(null);
        if (selectedFolder === node.id) setSelectedFolder(nasId(eltern));
        await ladeNas(eltern);
        return;
      }
      await api(`/nodes/${node.id}`, { method: 'DELETE' });
      if (openFileId === node.id) {
        setOpenFileId(null);
        navigate('#/files');
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Löschen fehlgeschlagen.');
    }
  }

  /** Upload in Teilen — so passen auch große Dateien durch den Tunnel. */
  async function uploadFiles(files: FileList | File[], zielId?: string) {
    /**
     * Ablageziel: der Ordner, auf den gerade gezeigt wurde, sonst der Ordner
     * der offenen Datei bzw. die Baumauswahl, sonst die oberste Ebene.
     */
    const parentId = zielId ?? folderForNew;
    if (istNas(parentId)) {
      const ziel = nasPfad(parentId);
      for (const file of Array.from(files)) {
        setUploads((prev) => [...prev, { name: file.name, percent: 0 }]);
        try {
          await nasHochladen(file, ziel, (percent) =>
            setUploads((prev) => prev.map((u) => (u.name === file.name ? { ...u, percent } : u))),
          );
        } catch (e) {
          setError(e instanceof Error ? `${file.name}: ${e.message}` : 'Upload fehlgeschlagen.');
        }
      }
      window.setTimeout(() => setUploads([]), 1200);
      await ladeNas(ziel);
      return;
    }
    for (const file of Array.from(files)) {
      setUploads((prev) => [...prev, { name: file.name, percent: 0 }]);
      try {
        const init = await api<{ uploadId: string }>('/uploads/init', {
          body: { parentId, name: file.name, size: file.size, mime: file.type || undefined },
        });
        const total = Math.max(1, Math.ceil(file.size / CHUNK));
        for (let index = 0; index < total; index++) {
          const slice = file.slice(index * CHUNK, Math.min(file.size, (index + 1) * CHUNK));
          const buffer = await slice.arrayBuffer();
          await api(`/uploads/${init.uploadId}/${index}`, { method: 'PUT', raw: buffer });
          setUploads((prev) =>
            prev.map((u) => (u.name === file.name ? { ...u, percent: Math.round(((index + 1) / total) * 95) } : u)),
          );
        }
        await api(`/uploads/${init.uploadId}/complete`, { method: 'POST', body: {} });
        setUploads((prev) => prev.map((u) => (u.name === file.name ? { ...u, percent: 100 } : u)));
      } catch (e) {
        setError(e instanceof Error ? `${file.name}: ${e.message}` : 'Upload fehlgeschlagen.');
      }
    }
    setTimeout(() => setUploads([]), 1200);
    await load();
  }

  async function download(node: NodeItem) {
    const token = getToken();
    const res = await fetch(`/api/nodes/${node.id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setError('Download fehlgeschlagen.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = node.kind === 'folder' ? `${node.name}.zip` : node.name;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** Einfügen: kopieren legt eine Kopie an, ausschneiden verschiebt. */
  async function paste() {
    if (!clipboard) return;
    try {
      if (clipboard.mode === 'copy') {
        await api(`/nodes/${clipboard.node.id}/copy`, { body: { parentId: selectedFolder } });
      } else {
        await api(`/nodes/${clipboard.node.id}`, { method: 'PATCH', body: { parentId: selectedFolder } });
      }
      setClipboard(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Einfügen fehlgeschlagen.');
    }
  }

  /** Rechtsklick-Menü passend zum Ziel (Knoten oder leerer Bereich). */
  function menuEntries(node: NodeItem | null): MenuEntry[] {
    if (node && istNas(node.id)) {
      const eintrag: NasEintrag = {
        pfad: nasPfad(node.id),
        name: node.name,
        typ: node.kind === 'folder' ? 'ordner' : 'datei',
        groesse: node.size,
        geaendert: node.updatedAt,
        art: node.special ?? 'sonstig',
      };
      const liste: MenuEntry[] = [
        {
          kind: 'item',
          label: node.kind === 'folder' ? 'Öffnen' : 'Ansehen',
          icon: <ExternalLink className="h-3.5 w-3.5" />,
          onClick: () => openNode(node),
        },
      ];
      if (node.kind === 'file') {
        liste.push({
          kind: 'item',
          label: 'Herunterladen',
          icon: <Download className="h-3.5 w-3.5" />,
          onClick: () => void nasHerunterladen(eintrag),
        });
      } else {
        /*
         * Anlegen und Hochladen auch aus dem Menü des Ordners selbst — bis 3.4.3
         * gab es hier nur Öffnen/Umbenennen/Löschen, die vier Aktionen der
         * Knopfleiste galten immer nur für die aktuelle Auswahl. Der Klick setzt
         * zuerst die Auswahl auf diesen Ordner; die Aktionen darunter hängen
         * beide an `folderForNew`.
         */
        liste.push({ kind: 'separator' });
        liste.push({
          kind: 'item',
          label: 'Neuer Ordner',
          icon: <FolderPlus className="h-3.5 w-3.5" />,
          onClick: () => {
            setSelectedFolder(node.id);
            setNewFolderOpen(true);
          },
        });
        liste.push({
          kind: 'item',
          label: 'Neue Datei',
          icon: <FilePlus className="h-3.5 w-3.5" />,
          onClick: () => {
            setSelectedFolder(node.id);
            neueDatei(node.id, node.name);
          },
        });
        liste.push({
          kind: 'item',
          label: 'Datei hochladen',
          icon: <Upload className="h-3.5 w-3.5" />,
          onClick: () => {
            setSelectedFolder(node.id);
            fileInput.current?.click();
          },
        });
        liste.push({
          kind: 'item',
          label: 'Ordner hochladen',
          icon: <FolderUp className="h-3.5 w-3.5" />,
          onClick: () => {
            setSelectedFolder(node.id);
            setOrdnerUpload(true);
          },
        });
      }
      liste.push({ kind: 'separator' });
      liste.push({
        kind: 'item',
        label: 'Umbenennen',
        icon: <Pencil className="h-3.5 w-3.5" />,
        onClick: () => {
          setRenaming(node);
          setRenameValue(node.name);
        },
      });
      liste.push({ kind: 'separator' });
      liste.push({
        kind: 'item',
        label: 'In den NAS-Papierkorb',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        onClick: () => void remove(node),
      });
      return liste;
    }
    const entries: MenuEntry[] = [];
    /*
     * Nur-Lese-Knoten (geteilt mit „ansehen") dürfen im Menü nichts anbieten,
     * was der Server ohnehin mit 403 abweist: anlegen, umbenennen, verschieben,
     * duplizieren, löschen, teilen. Vorher stand alles im Menü und lief ins
     * Leere — gemessen am 17.12.2026 mit einem Konto ohne Schreibrecht.
     */
    const schreibrecht = !node || node.permission !== 'view';
    if (node && node.permission === 'view') {
      entries.push({ kind: 'item', label: 'Nur Leserecht', disabled: true });
      entries.push({ kind: 'separator' });
    }
    if (schreibrecht) {
      entries.push({
        kind: 'item',
        label: 'Neuer Ordner',
        icon: <FolderPlus className="h-3.5 w-3.5" />,
        onClick: () => setNewFolderOpen(true),
      });
      entries.push({
        kind: 'item',
        label: 'Neue Datei',
        icon: <FilePlus className="h-3.5 w-3.5" />,
        onClick: () => neueDatei(node && node.kind === 'folder' ? node.id : folderForNew, node?.name ?? currentTitle),
      });
      entries.push({ kind: 'separator' });
      entries.push({
        kind: 'item',
        label: 'Einfügen',
        icon: <ClipboardPaste className="h-3.5 w-3.5" />,
        shortcut: 'Strg+V',
        disabled: !clipboard,
        onClick: () => void paste(),
      });
    }
    if (!node) return entries;

    entries.push({ kind: 'separator' });
    entries.push({
      kind: 'item',
      label: node.kind === 'folder' ? 'Öffnen' : schreibrecht ? 'Bearbeiten' : 'Ansehen',
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      onClick: () => openNode(node),
    });
    if (schreibrecht) {
      entries.push({
        kind: 'item',
        label: 'Umbenennen',
        icon: <Pencil className="h-3.5 w-3.5" />,
        onClick: () => {
          setRenaming(node);
          setRenameValue(node.name);
        },
      });
    }
    entries.push({ kind: 'separator' });
    entries.push({
      kind: 'item',
      label: 'Kopieren',
      icon: <Copy className="h-3.5 w-3.5" />,
      shortcut: 'Strg+C',
      onClick: () => setClipboard({ mode: 'copy', node }),
    });
    if (schreibrecht) {
      entries.push({
        kind: 'item',
        label: 'Ausschneiden',
        icon: <Scissors className="h-3.5 w-3.5" />,
        shortcut: 'Strg+X',
        onClick: () => setClipboard({ mode: 'cut', node }),
      });
      entries.push({
        kind: 'item',
        label: 'Duplizieren',
        icon: <CopyPlus className="h-3.5 w-3.5" />,
        onClick: async () => {
          try {
            await api(`/nodes/${node.id}/copy`, { body: { parentId: node.parentId ?? null } });
            await load();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Duplizieren fehlgeschlagen.');
          }
        },
      });
    }
    if (node.permission === 'owner') {
      entries.push({ kind: 'separator' });
      entries.push({
        kind: 'item',
        label: 'Teilen',
        icon: <Share2 className="h-3.5 w-3.5" />,
        onClick: () => setShareNode(node),
      });
    }
    entries.push({ kind: 'separator' });
    entries.push({
      kind: 'item',
      label: 'Herunterladen',
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: () => void download(node),
    });
    if (schreibrecht) {
      entries.push({ kind: 'separator' });
      entries.push({
        kind: 'item',
        label: 'In den Papierkorb',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        onClick: () => void remove(node),
      });
    }
    return entries;
  }

  const sharedRoots = nodes.filter((n) => n.shared);

  const treeBlock = (
    <>
      {/*
       * Vier Aktionen im 2×2-Raster, jede mit Tätigkeit und Gegenstand in der
       * Beschriftung (seit 3.0.3).
       *
       * Bis 3.0.2: ein Vorrang-Knopf „Neuer Ordner" über einer Dreierreihe
       * „Datei · Upload · Ordner" — drei Knöpfe ohne Verb, man musste raten, ob
       * angelegt oder hochgeladen wird. Jetzt: Datei erstellen | Datei
       * hochladen, darunter Ordner erstellen | Ordner hochladen. Reihenfolge
       * nach Tim: links das Anlegen, rechts das Hochladen.
       *
       * Die Leiste ist `flex: none`, damit sie beim Scrollen stehen bleibt.
       */}
      <div className="baum-aktionen">
        <button
          className="btn"
          onClick={() => neueDatei()}
          title="Neue Datei anlegen — Word, Excel, PowerPoint oder Text"
        >
          <FilePlus /> Datei erstellen
        </button>
        <button className="btn" onClick={() => fileInput.current?.click()} title="Dateien vom Rechner hochladen">
          <Upload /> Datei hochladen
        </button>
        <button className="btn" onClick={() => setNewFolderOpen(true)} title="Neuen Ordner anlegen">
          <FolderPlus /> Ordner erstellen
        </button>
        <button
          className="btn"
          onClick={() => setOrdnerUpload(true)}
          title="Ganzen Ordner hochladen — vom Rechner oder aus Google Drive"
        >
          <FolderUp /> Ordner hochladen
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-auto">
        <p className="label mt-2">{user?.nas ? 'Sync-Ordner' : 'Meine Dateien'}</p>
        {loading ? (
          <p className="px-2 py-4 text-xs text-muted">Lädt …</p>
        ) : (
          <Tree
            nodes={user?.nas ? nasKnoten : nodes.filter((n) => !n.shared)}
            selectedId={editorOffen ? openFileId : selectedFolder}
            onSelect={openNode}
            onDrop={(d, t) => void moveNode(d, t)}
            expanded={expanded}
            toggle={toggle}
            onContextMenu={(node, x, y) => setMenu({ x, y, node })}
            onFilesDrop={(files, ziel) => void uploadFiles(files, ziel)}
          />
        )}
        {sharedRoots.length > 0 && (
          <>
            <p className="label mt-4">Mit mir geteilt</p>
            <Tree
              nodes={sharedRoots}
              selectedId={editorOffen ? openFileId : selectedFolder}
              onSelect={openNode}
              onDrop={(d, t) => void moveNode(d, t)}
              expanded={expanded}
              toggle={toggle}
              onContextMenu={(node, x, y) => setMenu({ x, y, node })}
              onFilesDrop={(files, ziel) => void uploadFiles(files, ziel)}
            />
          </>
        )}
      </div>
    </>
  );

  /**
   * Reiterleiste über der Hauptspalte: offene Dokumente, Wechsel per Klick,
   * Schließen per Kreuz. Sie steht jetzt über der Ordnerliste, nicht nur über
   * dem Editor — PDFs öffnen ein Fenster darüber, ihre Reiter bleiben aber
   * sichtbar und holen das Fenster zurück.
   */
  const offeneNichtPdf = tabs.filter((t) => !istPdfId(t.id));
  const reiterLeiste =
    tabs.length > 0 ? (
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--line)] px-1.5 py-1">
        {editorOffen && (
          <>
            <button
              className="iconbtn md:hidden"
              onClick={() => setDrawerOpen(true)}
              title="Dateibaum öffnen"
              aria-label="Dateibaum öffnen"
            >
              <PanelLeftOpen />
            </button>
            <button
              className="iconbtn nur-desktop-inline"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Baum einklappen' : 'Baum ausklappen'}
              aria-label={sidebarOpen ? 'Baum einklappen' : 'Baum ausklappen'}
            >
              {sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
            </button>
          </>
        )}
        <div className="scroll-thin flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const aktiv = split && fokus === 'rechts' ? tab.id === zweite : tab.id === openFileId;
            const offenIrgendwo = tab.id === openFileId || (split && tab.id === zweite);
            return (
              <span key={tab.id} className={`reiter ${aktiv ? 'is-aktiv' : offenIrgendwo ? 'is-offen' : ''}`}>
                <button className="max-w-[11rem] truncate" onClick={() => reiteWaehlen(tab.id)} title={tab.name}>
                  {tab.name}
                </button>
                <button
                  className="rounded p-0.5 text-muted hover:text-[var(--danger)]"
                  onClick={() => tabSchliessen(tab.id)}
                  title="Reiter schließen"
                  aria-label={`${tab.name} schließen`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>
        {offeneNichtPdf.length > 1 && (
          <button
            className={`btn btn-ghost nur-desktop-flex !px-1.5 !py-1 ${split ? 'text-[var(--accent)]' : ''}`}
            onClick={splitUmschalten}
            title={split ? 'Splitscreen schließen' : 'Zweites Dokument daneben öffnen'}
            aria-label={split ? 'Splitscreen schließen' : 'Zweites Dokument daneben öffnen'}
          >
            <Columns2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    ) : null;

  return (
    <Shell tab="files">
      <div className="flex h-full min-h-0 overflow-hidden">
        {/*
         * Baum: feste Spalte auf großen Bildschirmen, Ausklapper auf dem Handy.
         *
         * `min-h-0 overflow-hidden` macht die Spalte zur geschlossenen Säule: nur
         * das Baumfeld darin scrollt, Knopfleiste und Überschrift bleiben stehen
         * (seit 3.0.3). 18 statt 17 rem, damit „Datei hochladen" und „Ordner
         * hochladen" in einer Zeile Platz haben.
         */}
        {sidebarOpen && (
          <aside className="hidden w-[18rem] min-h-0 shrink-0 flex-col overflow-hidden border-r border-[var(--line)] p-3 md:flex">
            <p className="mb-2 shrink-0 px-1 text-[13px] font-semibold">Dateibaum</p>
            {treeBlock}
          </aside>
        )}

        {drawerOpen && (
          /*
           * Der Ausklapper füllt den ganzen Bildschirm (seit 3.4.3). Bei 19 rem
           * Breite fraß der Einzug von 10 px je Ebene den Platz: ab der dritten
           * Ebene waren die Namen abgeschnitten und nicht mehr unterscheidbar.
           * Vollbild gibt jeder Ebene die volle Breite, ohne den Einzug zu
           * verkleinern. Ein Tipp auf Ordner oder Datei schließt ihn wie bisher.
           *
           * z-60: über der unteren Leiste (z-50), sonst verdecken die fünf Ziele
           * die letzten Baumzeilen; unter Blatt (80) und Dialog (70).
           */
          <div
            className="fixed inset-0 z-[60] flex min-h-0 flex-col overflow-hidden bg-[var(--bg)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Dateibaum"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
              <p className="serif text-[15px]">Dateien</p>
              <button
                className="btn btn-ghost !min-h-11 !min-w-11 !px-0"
                onClick={() => setDrawerOpen(false)}
                title="Baum schließen"
                aria-label="Baum schließen"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">{treeBlock}</div>
          </div>
        )}

        <main
          className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${dragging ? 'bg-[var(--accent-soft)]' : ''}`}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (e.dataTransfer.files?.length) {
              e.preventDefault();
              setDragging(false);
              void uploadFiles(e.dataTransfer.files);
            }
          }}
        >
          {/*
           * In der Ordneransicht gibt es KEINE eigene Werkzeugleiste: Titel,
           * Zähler, Baum-Schalter, Assistent und — bei geöffneter Datei — die
           * Dokument-Kopfzeile sind jeweils die einzige Leiste. Vorher lagen hier
           * zwei übereinander („Alle Dateien · Assistent" und „Alle Dateien ·
           * 2 Ordner, 0 Dateien"), dazu kamen die Anlege-Knöpfe doppelt vor.
           */}

          {error && (
            <p className="mx-3 mt-2 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]">
              {error}
            </p>
          )}

          {uploads.length > 0 && (
            <div className="mx-3 mt-2 space-y-2">
              {uploads.map((u) => (
                <div key={u.name} className="card p-3">
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="truncate">{u.name}</span>
                    <span className="text-muted">{u.percent}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--accent-soft)]">
                    <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${u.percent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex min-h-0 flex-1">
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
            {reiterLeiste}
            {openFileId && editorOffen ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div
                  className={`min-h-0 flex-1 ${
                    split && zweite ? 'grid grid-rows-1 lg:grid-cols-2 lg:divide-x lg:divide-[var(--line)]' : 'flex'
                  }`}
                >
                  <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" onMouseDown={() => setFokus('links')}>
                    <EditorPane
                      nodeId={openFileId}
                      stand={stand}
                      onClose={() => tabSchliessen(openFileId)}
                      zusatz={<AssistentKnopf onClick={() => setChatOffen(true)} versteckt={chatOffen} />}
                    />
                  </div>
                  {split && zweite && (
                    <div className="hidden h-full min-h-0 min-w-0 flex-1 flex-col lg:flex" onMouseDown={() => setFokus('rechts')}>
                      <EditorPane nodeId={zweite} onClose={() => tabSchliessen(zweite)} />
                    </div>
                  )}
                </div>
              </div>
            ) : selectedFolder && istNas(selectedFolder) ? (
              <div className="flex h-full min-h-0 flex-col">
                {/* In einem Sync-Ordner: Pfadleiste wie in der Ablage, darunter der
                    Bereich mit Liste, Vorschau und Editor. */}
                <div className="dateikopf flex min-w-0 items-center gap-2 border-b border-[var(--line)] px-2 py-1.5">
                  <button
                    className="iconbtn md:hidden"
                    onClick={() => setDrawerOpen(true)}
                    title="Baum öffnen"
                    aria-label="Baum öffnen"
                  >
                    <PanelLeftOpen />
                  </button>
                  <button
                    className="iconbtn nur-desktop-inline"
                    onClick={() => setSidebarOpen((v) => !v)}
                    title={sidebarOpen ? 'Baum einklappen' : 'Baum ausklappen'}
                    aria-label={sidebarOpen ? 'Baum einklappen' : 'Baum ausklappen'}
                  >
                    {sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                  </button>
                  <span className="datei-icon" aria-hidden="true">
                    <HardDrive />
                  </span>
                  <div className="min-w-0 flex-1">
                    <nav className="pfad" aria-label="Pfad">
                      <button type="button" className="pfad__teil" onClick={() => setSelectedFolder(null)}>
                        Alle Dateien
                      </button>
                      {breadcrumb.map((teil, index) => (
                        <Fragment key={teil.id}>
                          <ChevronRight className="pfad__trenner" aria-hidden="true" />
                          <button
                            type="button"
                            className="pfad__teil"
                            aria-current={index === breadcrumb.length - 1 ? 'page' : undefined}
                            onClick={() => waehleOrdner(teil)}
                            title={teil.name}
                          >
                            {teil.name}
                          </button>
                        </Fragment>
                      ))}
                    </nav>
                    <p className="truncate text-[11px] text-muted">
                      Über Syncthing geteilt — Änderungen liegen sofort auf NAS, Laptop und Handy.
                    </p>
                  </div>
                  <AssistentKnopf onClick={() => setChatOffen(true)} versteckt={chatOffen} />
                </div>
                <div className="scroll-thin min-h-0 flex-1 overflow-auto p-3">
                  <SyncBereich
                    pfad={nasPfad(selectedFolder)}
                    onPfad={nasGehe}
                    startDatei={nasStart}
                    pfadleiste={false}
                  />
                </div>
              </div>
            ) : (
              <>
                {/*
                 * Inhalt des gewählten Ordners — seit 3.0.2 nur noch die Dateien.
                 *
                 * Die Unterordner standen bis 3.0.1 zusätzlich als Kacheln hier,
                 * obwohl sie im Baum links direkt darüber stehen. Doppelt, und bei
                 * tiefen Bäumen unübersichtlich. Jetzt führt der Baum (und der
                 * klickbare Pfad oben) durch die Ordner, hier stehen nur Dateien
                 * mit Name, Größe und Datum; Tipp bzw. Klick öffnet.
                 */}
                <div className="flex h-full min-h-0 flex-col">
                  {/*
                   * Brotkrumen und Zähler — das ist die einzige Leiste über der
                   * Dokumentfläche. Baum-Schalter und Assistent sitzen mit drin,
                   * damit nicht wieder eine zweite Leiste entsteht.
                   */}
                  <div className="dateikopf flex min-w-0 items-center gap-2 border-b border-[var(--line)] px-2 py-1.5">
                    <button
                      className="iconbtn md:hidden"
                      onClick={() => setDrawerOpen(true)}
                      title="Baum öffnen"
                      aria-label="Baum öffnen"
                    >
                      <PanelLeftOpen />
                    </button>
                    <button
                      className="iconbtn nur-desktop-inline"
                      onClick={() => setSidebarOpen((v) => !v)}
                      title={sidebarOpen ? 'Baum einklappen' : 'Baum ausklappen'}
                      aria-label={sidebarOpen ? 'Baum einklappen' : 'Baum ausklappen'}
                    >
                      {sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                    </button>
                    <span className="datei-icon" aria-hidden="true">
                      <FolderOpen />
                    </span>
                    <div className="min-w-0 flex-1">
                      {/*
                       * Pfad statt bloßem Ordnernamen: Die Unterordner stehen seit
                       * 3.0.2 nur noch im Baum. Damit man trotzdem wieder hochkommt,
                       * ist hier jeder Schritt anklickbar — „Alle Dateien" eingeschlossen.
                       */}
                      <nav className="pfad" aria-label="Pfad">
                        <button
                          type="button"
                          className="pfad__teil"
                          aria-current={selectedFolder ? undefined : 'page'}
                          onClick={() => setSelectedFolder(null)}
                        >
                          Alle Dateien
                        </button>
                        {breadcrumb.map((teil, index) => (
                          <Fragment key={teil.id}>
                            <ChevronRight className="pfad__trenner" aria-hidden="true" />
                            <button
                              type="button"
                              className="pfad__teil"
                              aria-current={index === breadcrumb.length - 1 ? 'page' : undefined}
                              onClick={() => waehleOrdner(teil)}
                              title={teil.name}
                            >
                              {teil.name}
                            </button>
                          </Fragment>
                        ))}
                      </nav>
                      <p className="truncate text-[11px] text-muted tabular-nums">
                        {inhalt.dateien.length} {inhalt.dateien.length === 1 ? 'Datei' : 'Dateien'}
                        {inhalt.ordner.length > 0 && ` · ${inhalt.ordner.length} Unterordner`}
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      <button
                        className="btn btn-primary nur-mobil !min-h-11 !px-3"
                        onClick={() => setAktionenOffen(true)}
                        aria-haspopup="dialog"
                      >
                        <Plus />
                        <span className="dateikopf__wort">Neu</span>
                      </button>
                      <AssistentKnopf onClick={() => setChatOffen(true)} versteckt={chatOffen} />
                    </div>
                  </div>

                  <div className="scroll-thin min-h-0 flex-1 overflow-auto p-3">
                    {inhalt.dateien.length === 0 ? (
                      <div className="leer">
                        <div className="leer__icon" aria-hidden="true">
                          {inhalt.ordner.length > 0 ? <Folder /> : <FolderPlus />}
                        </div>
                        <div className="leer__titel">
                          {inhalt.ordner.length > 0 ? 'Keine Dateien in diesem Ordner' : 'Hier liegt noch nichts'}
                        </div>
                        <p className="leer__satz">
                          {inhalt.ordner.length > 0 ? (
                            <>
                              Die {inhalt.ordner.length} Unterordner stehen im Baum links — dort aufklappen, um
                              weiterzugehen.
                            </>
                          ) : (
                            <>
                              Leg die erste Datei an oder zieh eine ins Fenster — sie landet in „
                              {selectedFolder ? currentTitle : 'Alle Dateien'}“.
                            </>
                          )}
                        </p>
                        {/* Der Weg zum Anlegen lag nur im Rechtsklick-Menü und im Seiten-Drawer.
                            Auf dem Handy gibt es keinen Rechtsklick — hier steht er direkt. */}
                        <div className="seite__aktionen">
                          {inhalt.ordner.length > 0 && (
                            <button className="btn nur-mobil" onClick={() => setDrawerOpen(true)}>
                              <PanelLeftOpen /> Baum öffnen
                            </button>
                          )}
                          <button
                            className="btn btn-primary"
                            onClick={() => neueDatei()}
                          >
                            <FilePlus /> Neue Datei
                          </button>
                          <button className="btn" onClick={() => fileInput.current?.click()}>
                            <Upload /> Hochladen
                          </button>
                        </div>
                      </div>
                    ) : (
                      <ul className="liste card overflow-hidden">
                        {inhalt.dateien.map((f) => (
                          <li key={f.id}>
                            <button className="liste__zeile" onClick={() => openNode(f)}>
                              <span className="datei-icon" aria-hidden="true">
                                <FileText />
                              </span>
                              <span className="list__haupt">
                                <span className="list__titel">{f.name}</span>
                                <span className="list__neben">
                                  {groesseText(f.size)} ·{' '}
                                  {new Date(f.updatedAt).toLocaleDateString('de-DE', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                  })}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            )}
            </div>
            <AssistentChat
              offen={chatOffen}
              onSchliessen={() => setChatOffen(false)}
              onDateiAendert={() => void load()}
              offeneDatei={openFile ? { id: openFile.id, name: openFile.name } : null}
              onOffeneDateiGeaendert={() => {
                setStand((s) => s + 1);
                void load();
              }}
            />
          </div>

          {/*
           * PDF im eigenen Fenster: Die Hauptansicht bleibt bei der Ordnerliste,
           * das Dokument schwebt darüber. Die Hülle lässt Klicks durch, damit
           * Baum und Liste bedienbar bleiben (Ordnerwechsel schließt das
           * Fenster). Auf dem Handy füllt es den Bereich, damit Textfelder und
           * Stifte Platz haben.
           */}
          {pdfAktiv && openFileId && (
            <DokumentFenster titel={openFile?.name ?? 'PDF'} onSchliessen={() => tabSchliessen(openFileId)}>
              <EditorPane nodeId={openFileId} stand={stand} onClose={() => tabSchliessen(openFileId)} />
            </DokumentFenster>
          )}
        </main>
      </div>

      {ordnerUpload && (
        <OrdnerUpload
          parentId={folderForNew}
          parentName={currentTitle}
          onClose={() => setOrdnerUpload(false)}
          onFertig={() => void load()}
        />
      )}

      <input
        ref={fileInput}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void uploadFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {newFolderOpen && (
        <Modal title="Neuer Ordner" subtitle={currentTitle} onClose={() => setNewFolderOpen(false)}>
          <div className="space-y-3">
            <div>
              <label className="label">Name</label>
              <input
                className="input"
                autoFocus
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void createFolder()}
                placeholder="z. B. IT11b oder LF4 Netzwerke"
              />
            </div>
            <button className="btn btn-primary w-full" onClick={() => void createFolder()} disabled={!folderName.trim()}>
              Anlegen
            </button>
          </div>
        </Modal>
      )}

      {renaming && (
        <Modal title="Umbenennen" onClose={() => setRenaming(null)}>
          <div className="space-y-3">
            <div>
              <label className="label">Neuer Name</label>
              <input
                className="input"
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void rename()}
              />
            </div>
            <button className="btn btn-primary w-full" onClick={() => void rename()} disabled={!renameValue.trim()}>
              Speichern
            </button>
          </div>
        </Modal>
      )}

      {shareNode && <ShareDialog node={shareNode} onClose={() => setShareNode(null)} />}

      {menu && <ContextMenu x={menu.x} y={menu.y} entries={menuEntries(menu.node)} onClose={() => setMenu(null)} />}

      {fileDialog && (
        <CreateFileDialog
          parentId={fileDialog.parentId}
          parentName={fileDialog.parentName}
          nurText={zielIstSync(fileDialog.parentId)}
          anlegen={zielIstSync(fileDialog.parentId) ? dateiImSyncAnlegen : undefined}
          onClose={() => setFileDialog(null)}
          onCreated={(node) => {
            void load();
            if (node.kind === 'file') openNode(node);
          }}
        />
      )}

      {aktionenOffen && (
        <div
          className="sheet-huelle"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAktionenOffen(false);
          }}
        >
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Neu anlegen">
            <span className="sheet__griff" aria-hidden="true" />
            <p className="sheet__titel">In „{selectedFolder ? currentTitle : 'Alle Dateien'}“</p>
            <div className="sheet__liste">
              <button
                type="button"
                className="sheet__punkt"
                onClick={() => {
                  setAktionenOffen(false);
                  neueDatei();
                }}
              >
                <FilePlus />
                <span>Datei erstellen</span>
              </button>
              <button
                type="button"
                className="sheet__punkt"
                onClick={() => {
                  setAktionenOffen(false);
                  fileInput.current?.click();
                }}
              >
                <Upload />
                <span>Datei hochladen</span>
              </button>
              <button
                type="button"
                className="sheet__punkt"
                onClick={() => {
                  setAktionenOffen(false);
                  setNewFolderOpen(true);
                }}
              >
                <FolderPlus />
                <span>Ordner erstellen</span>
              </button>
              <button
                type="button"
                className="sheet__punkt"
                onClick={() => {
                  setAktionenOffen(false);
                  setOrdnerUpload(true);
                }}
              >
                <FolderUp />
                <span>Ordner hochladen</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}

/** Dateigröße kurz und lesbar (B, KB, MB, GB). */
function groesseText(bytes: number): string {
  if (!bytes) return '0 B';
  const einheit = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(einheit.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${einheit[i]}`;
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, MessageSquarePlus, Paperclip, Send, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Shell } from '../components/Shell';
import { Modal } from '../components/Modal';
import { navigate } from '../App';
import type { NodeItem } from '../lib/types';

type Mitglied = { id: number; name: string; email: string };
type Chat = {
  id: string;
  art: 'direkt' | 'gruppe';
  titel: string | null;
  letzte: string | null;
  letzteZeit: string | null;
  ungelesen: number;
  mitglieder: Mitglied[];
};
type Nachricht = {
  id: string;
  text: string;
  zeit: string;
  userId: number;
  name: string;
  datei: { id: string; name: string } | null;
};

function chatName(chat: Chat, ich: number): string {
  if (chat.art === 'gruppe') return chat.titel || 'Gruppe';
  const anderer = chat.mitglieder.find((m) => m.id !== ich);
  return anderer?.name ?? 'Chat';
}

export function ChatPage() {
  const { user } = useAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [aktiv, setAktiv] = useState<string | null>(null);
  const [nachrichten, setNachrichten] = useState<Nachricht[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [neuDialog, setNeuDialog] = useState(false);
  const [nutzer, setNutzer] = useState<Mitglied[]>([]);
  const [auswahl, setAuswahl] = useState<number[]>([]);
  const [gruppenTitel, setGruppenTitel] = useState('');
  const [busy, setBusy] = useState(false);
  const [dateiDialog, setDateiDialog] = useState(false);
  const [dateien, setDateien] = useState<NodeItem[]>([]);
  const [dateiSuche, setDateiSuche] = useState('');
  const endeRef = useRef<HTMLDivElement | null>(null);

  const ich = user?.id ?? 0;

  const chatsLaden = useCallback(async () => {
    try {
      const daten = await api<{ chats: Chat[] }>('/chat');
      setChats(daten.chats);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chats konnten nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void chatsLaden();
  }, [chatsLaden]);

  const chat = useMemo(() => chats.find((c) => c.id === aktiv) ?? null, [chats, aktiv]);

  const nachrichtenLaden = useCallback(async (chatId: string) => {
    try {
      const daten = await api<{ nachrichten: Nachricht[] }>(`/chat/${chatId}`);
      setNachrichten(daten.nachrichten);
    } catch {
      /* Liste bleibt stehen */
    }
  }, []);

  useEffect(() => {
    if (!aktiv) {
      setNachrichten([]);
      return;
    }
    void nachrichtenLaden(aktiv);
    const timer = window.setInterval(() => {
      void nachrichtenLaden(aktiv);
      void chatsLaden();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [aktiv, nachrichtenLaden, chatsLaden]);

  useEffect(() => {
    endeRef.current?.scrollIntoView({ block: 'end' });
  }, [nachrichten.length]);

  async function chatAnlegen() {
    if (!auswahl.length) return;
    setBusy(true);
    try {
      const antwort = await api<{ id: string }>('/chat', {
        body: { mitglieder: auswahl, titel: auswahl.length > 1 ? gruppenTitel.trim() || 'Gruppe' : null },
      });
      setNeuDialog(false);
      setAuswahl([]);
      setGruppenTitel('');
      await chatsLaden();
      setAktiv(antwort.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chat konnte nicht angelegt werden.');
    } finally {
      setBusy(false);
    }
  }

  async function senden(nodeId?: string) {
    if (!aktiv) return;
    const inhalt = text.trim();
    if (!inhalt && !nodeId) return;
    setText('');
    try {
      await api(`/chat/${aktiv}/nachricht`, { body: { text: inhalt, nodeId: nodeId ?? null } });
      await nachrichtenLaden(aktiv);
      await chatsLaden();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nachricht konnte nicht gesendet werden.');
      setText(inhalt);
    }
  }

  async function nutzerLaden() {
    if (nutzer.length) return;
    try {
      const daten = await api<{ users: Mitglied[] }>('/shares/users/all');
      setNutzer(daten.users);
    } catch {
      setNutzer([]);
    }
  }

  async function dateienLaden() {
    if (dateien.length) return;
    try {
      const daten = await api<{ nodes: NodeItem[] }>('/nodes/tree');
      setDateien(daten.nodes.filter((n) => n.kind === 'file' && !n.shared));
    } catch {
      setDateien([]);
    }
  }

  const gefilterteDateien = useMemo(() => {
    const suche = dateiSuche.trim().toLowerCase();
    return dateien.filter((d) => !suche || d.name.toLowerCase().includes(suche)).slice(0, 60);
  }, [dateien, dateiSuche]);

  return (
    <Shell tab="chat">
      <div className="flex h-full min-h-0">
        {/* Liste: auf dem Handy nur, solange kein Chat offen ist */}
        <aside className={`w-full shrink-0 flex-col border-r border-[var(--line)] md:flex md:w-72 ${aktiv ? 'hidden' : 'flex'}`}>
          <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-2">
            <p className="serif text-[15px]">Chats</p>
            <button
              className="btn btn-ghost !px-2 !py-1"
              onClick={() => {
                setNeuDialog(true);
                void nutzerLaden();
              }}
              title="Neuer Chat"
            >
              <MessageSquarePlus className="h-4 w-4" />
            </button>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-auto p-2">
            {loading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-lg bg-[var(--surface-2)]" />
                ))}
              </div>
            ) : chats.length === 0 ? (
              <p className="px-2 py-6 text-center text-[12px] text-muted">
                Noch keine Unterhaltung. Leg oben rechts einen Chat an.
              </p>
            ) : (
              <ul className="space-y-1">
                {chats.map((c) => (
                  <li key={c.id}>
                    <button
                      className={`w-full rounded-lg px-2.5 py-2 text-left transition hover:bg-[var(--accent-soft)] ${
                        c.id === aktiv ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                      onClick={() => setAktiv(c.id)}
                    >
                      <span className="flex items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{chatName(c, ich)}</span>
                        {c.ungelesen > 0 && c.id !== aktiv && (
                          <span className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 text-[10px] font-semibold text-[var(--on-accent)]">
                            {c.ungelesen}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[10.5px] text-muted">
                        {c.art === 'gruppe' ? `${c.mitglieder.length} Mitglieder · ` : ''}
                        {c.letzte || 'neu'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* Unterhaltung */}
        <section className={`min-w-0 flex-1 flex-col ${aktiv ? 'flex' : 'hidden md:flex'}`}>
          {chat ? (
            <>
              <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
                <button className="btn btn-ghost !px-2 md:hidden" onClick={() => setAktiv(null)} title="Zurück">
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold">{chatName(chat, ich)}</p>
                  <p className="truncate text-[10.5px] text-muted">
                    {chat.mitglieder.map((m) => (m.id === ich ? 'du' : m.name)).join(', ')}
                  </p>
                </div>
                {chat.art === 'gruppe' && <Users className="h-4 w-4 text-muted" />}
              </div>

              <div className="scroll-thin min-h-0 flex-1 space-y-2 overflow-auto p-3">
                {nachrichten.length === 0 ? (
                  <p className="py-8 text-center text-[12px] text-muted">Noch keine Nachrichten.</p>
                ) : (
                  nachrichten.map((n) => {
                    const eigen = n.userId === ich;
                    return (
                      <div key={n.id} className={`flex ${eigen ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[78%] rounded-xl px-3 py-2 ${
                            eigen ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'border border-[var(--line)] bg-[var(--surface-2)]'
                          }`}
                        >
                          {!eigen && <p className="mb-0.5 text-[10px] font-medium opacity-70">{n.name}</p>}
                          {n.text && <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed">{n.text}</p>}
                          {n.datei && (
                            <button
                              className={`mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] ${
                                eigen ? 'bg-black/15' : 'bg-[var(--accent-soft)]'
                              }`}
                              onClick={() => {
                                navigate(`#/datei/${n.datei!.id}`);
                              }}
                            >
                              <Paperclip className="h-3 w-3" /> {n.datei.name}
                            </button>
                          )}
                          <p className="mt-0.5 text-right text-[9.5px] opacity-60">
                            {new Date(n.zeit).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endeRef} />
              </div>

              <div className="flex items-end gap-2 border-t border-[var(--line)] p-2">
                <button
                  className="btn btn-ghost !px-2"
                  onClick={() => {
                    setDateiDialog(true);
                    void dateienLaden();
                  }}
                  title="Datei anhängen"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <textarea
                  className="input max-h-32 min-h-[42px] flex-1 resize-none py-2"
                  rows={1}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void senden();
                    }
                  }}
                  placeholder="Nachricht …"
                />
                <button className="btn btn-primary !px-3" onClick={() => void senden()} disabled={!text.trim()} title="Senden">
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="max-w-sm text-center">
                <p className="serif text-lg">Unterhaltungen</p>
                <p className="mt-1 text-[12px] text-muted">
                  Wähle links einen Chat oder leg einen neuen an. Dateien schickst du als Anhang — die Empfänger bekommen
                  Leserecht darauf.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {error && (
        <p className="fixed bottom-20 left-3 right-3 z-40 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)] md:left-80">
          {error}
        </p>
      )}

      {neuDialog && (
        <Modal title="Neuer Chat" onClose={() => setNeuDialog(false)}>
          <div className="space-y-3">
            <div>
              <label className="label">Mitglieder</label>
              <div className="scroll-thin max-h-56 space-y-1 overflow-auto rounded-xl border border-[var(--line)] p-2">
                {nutzer.length === 0 ? (
                  <p className="px-1 py-2 text-[12px] text-muted">Keine anderen Nutzer vorhanden.</p>
                ) : (
                  nutzer.map((n) => (
                    <label key={n.id} className="flex min-h-[40px] items-center gap-2 rounded-lg px-1.5 text-[12.5px]">
                      <input
                        type="checkbox"
                        checked={auswahl.includes(n.id)}
                        onChange={(e) =>
                          setAuswahl((alt) => (e.target.checked ? [...alt, n.id] : alt.filter((id) => id !== n.id)))
                        }
                      />
                      <span className="min-w-0 flex-1 truncate">{n.name}</span>
                      <span className="truncate text-[10.5px] text-muted">{n.email}</span>
                    </label>
                  ))
                )}
              </div>
            </div>
            {auswahl.length > 1 && (
              <div>
                <label className="label">Gruppenname</label>
                <input className="input" value={gruppenTitel} onChange={(e) => setGruppenTitel(e.target.value)} placeholder="z. B. IT11b Projekt" />
              </div>
            )}
            <button className="btn btn-primary w-full" onClick={() => void chatAnlegen()} disabled={busy || !auswahl.length}>
              Chat starten
            </button>
          </div>
        </Modal>
      )}

      {dateiDialog && (
        <Modal title="Datei anhängen" onClose={() => setDateiDialog(false)}>
          <div className="space-y-2">
            <input
              className="input"
              autoFocus
              value={dateiSuche}
              onChange={(e) => setDateiSuche(e.target.value)}
              placeholder="Datei suchen …"
            />
            <div className="scroll-thin max-h-72 overflow-auto rounded-xl border border-[var(--line)]">
              {gefilterteDateien.length === 0 ? (
                <p className="px-3 py-4 text-center text-[12px] text-muted">Keine Datei gefunden.</p>
              ) : (
                gefilterteDateien.map((datei) => (
                  <button
                    key={datei.id}
                    className="flex min-h-[40px] w-full items-center gap-2 border-b border-[var(--line)] px-3 text-left last:border-0 hover:bg-[var(--accent-soft)]"
                    onClick={() => {
                      setDateiDialog(false);
                      void senden(datei.id);
                    }}
                  >
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate text-[12px]">{datei.name}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </Modal>
      )}
    </Shell>
  );
}

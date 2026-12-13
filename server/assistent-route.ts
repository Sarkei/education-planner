import { Router } from 'express';
import { requireAuth, fail, nodeAccess, type AuthRequest } from './guards';
import { agentLauf, resolveProvider, WERKZEUGE } from './assistent';
import { pool } from './db';
import { sicher } from './async-router';

export const assistentRouter = sicher(Router());

/** Tabelle beim Start anlegen, falls sie fehlt. */
let tabelleBereit = false;
async function stelleTabelleSicher(): Promise<void> {
  if (tabelleBereit) return;
  await pool.query(
    `CREATE TABLE IF NOT EXISTS assistent_nachrichten (
        id          BIGSERIAL PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rolle       TEXT    NOT NULL,
        inhalt      TEXT    NOT NULL DEFAULT '',
        erstellt_am TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
  );
  await pool.query(
    'CREATE INDEX IF NOT EXISTS assistent_nachrichten_user_idx ON assistent_nachrichten (user_id, id DESC)',
  );
  tabelleBereit = true;
}

/** Zustand: ist ein KI-Provider eingerichtet, welche Werkzeuge gibt es? */
assistentRouter.get('/status', requireAuth, (_req: AuthRequest, res) => {
  const cfg = resolveProvider();
  res.json({
    bereit: Boolean(cfg),
    anbieter: cfg?.name ?? null,
    modell: cfg?.model ?? null,
    werkzeuge: WERKZEUGE.map((w) => ({ name: w.name, beschreibung: w.beschreibung })),
  });
});

/** Verlauf eines Nutzers laden. */
assistentRouter.get('/verlauf', requireAuth, async (req: AuthRequest, res) => {
  await stelleTabelleSicher();
  const { rows } = await pool.query(
    `SELECT id, rolle, inhalt, erstellt_am FROM assistent_nachrichten
      WHERE user_id = $1 ORDER BY id DESC LIMIT 60`,
    [req.userId],
  );
  res.json({ nachrichten: rows.reverse() });
});

/** Verlauf leeren. */
assistentRouter.delete('/verlauf', requireAuth, async (req: AuthRequest, res) => {
  await stelleTabelleSicher();
  await pool.query('DELETE FROM assistent_nachrichten WHERE user_id = $1', [req.userId]);
  res.json({ ok: true });
});

/** Eine Frage an den Assistenten; führt Werkzeuge aus und liefert alle Schritte. */
assistentRouter.post('/frage', requireAuth, async (req: AuthRequest, res) => {
  const body = (req.body ?? {}) as { frage?: unknown; dateiId?: unknown };
  const frage = String(body.frage ?? '').trim();
  /** Die Datei, die im rechten Bereich offen ist — der Assistent soll sie kennen. */
  const offeneDateiId = typeof body.dateiId === 'string' && body.dateiId ? body.dateiId : null;
  if (!frage) {
    fail(res, 400, 'leer', 'Die Frage fehlt.');
    return;
  }
  if (frage.length > 8000) {
    fail(res, 400, 'zu-lang', 'Die Frage ist zu lang (max. 8000 Zeichen).');
    return;
  }

  await stelleTabelleSicher();

  // Verlauf der letzten Runden mitgeben, damit Rückfragen funktionieren
  const { rows } = await pool.query<{ rolle: string; inhalt: string }>(
    `SELECT rolle, inhalt FROM assistent_nachrichten WHERE user_id = $1 ORDER BY id DESC LIMIT 12`,
    [req.userId],
  );
  const verlauf = rows
    .reverse()
    .map((r) => ({ role: r.rolle === 'assistent' ? 'assistant' : 'user', content: r.inhalt }));

  /*
   * Kontext „offene Datei".
   *
   * Ohne diesen Block wusste der Assistent nur, was im Verlauf stand: welche
   * Datei der Nutzer gerade vor sich hat, erfuhr er nie — „füll das aus" war
   * deshalb nicht eindeutig, und live am selben Dokument arbeiten ging gar nicht.
   * Jetzt reicht die Oberfläche die ID mit, hier wird der Name geprüft und der
   * Hinweis in den Systemprompt gehängt.
   */
  let kontext = '';
  if (offeneDateiId) {
    const zugriff = await nodeAccess(offeneDateiId, req.userId!);
    if (zugriff && zugriff.node.kind === 'file') {
      kontext =
        `\n\nAKTUELL GEÖFFNETE DATEI (der Nutzer sieht sie gerade im Dokumentbereich):\n` +
        `- Name: „${zugriff.node.name}"\n- id: ${zugriff.node.id}\n` +
        `Bezieht sich die Frage auf „das Dokument", „die Datei", „hier", „das Blatt" oder „die offene Datei", ist AUSSCHLIESSLICH diese Datei gemeint. ` +
        `Lies sie mit „lesen" (id oben), bevor du antwortest oder etwas änderst. ` +
        `Nenne sie in deiner Antwort beim Namen. Verweise NICHT auf Dateien aus dem bisherigen Gesprächsverlauf — ` +
        `der Verlauf ist älter als die Anzeige rechts und kann sich auf eine andere Datei beziehen.`;
    }
  }

  try {
    const ergebnis = await agentLauf(frage, req.userId!, verlauf, 12, kontext, offeneDateiId);

    // Frage und Antwort sichern
    await pool.query('INSERT INTO assistent_nachrichten (user_id, rolle, inhalt) VALUES ($1,$2,$3)', [
      req.userId,
      'nutzer',
      frage,
    ]);
    const zusammenfassung = ergebnis.schritte
      .filter((s) => s.art === 'text')
      .map((s) => (s.art === 'text' ? s.text : ''))
      .join('\n\n');
    const aktionen = ergebnis.schritte
      .filter((s) => s.art === 'werkzeug')
      .map((s) => (s.art === 'werkzeug' ? `${s.name}: ${s.ergebnis}` : ''))
      .join('\n');
    await pool.query('INSERT INTO assistent_nachrichten (user_id, rolle, inhalt) VALUES ($1,$2,$3)', [
      req.userId,
      'assistent',
      [zusammenfassung, aktionen ? `\n\nAktionen:\n${aktionen}` : ''].join('').trim(),
    ]);

    /**
     * Hat der Assistent die offene Datei verändert? Die Werkzeuge melden das
     * selbst (über die ID), nicht mehr über eine Textsuche in den Argumenten —
     * die schlug fehl, sobald das Werkzeug nur den Dateinamen kannte.
     */
    const hatGeaendert = Boolean(ergebnis.offeneDateiGeaendert);

    res.json({ schritte: ergebnis.schritte, fehler: ergebnis.fehler ?? null, dateiGeaendert: Boolean(hatGeaendert) });
  } catch (e) {
    fail(res, 500, 'fehler', e instanceof Error ? e.message : 'Der Assistent ist gescheitert.');
  }
});

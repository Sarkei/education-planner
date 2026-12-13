import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool } from './db';
import { canWrite, fail, nodeAccess, requireAuth, type AuthRequest } from './guards';
import { sicher } from './async-router';

/**
 * Chat zwischen den Nutzern des Planners.
 *
 * Ein direkter Chat ist ein Chat mit genau zwei Mitgliedern; alles andere ist
 * eine Gruppe. Dateien werden nicht kopiert, sondern als Knoten-Verweis
 * verschickt — beim Senden bekommen alle anderen Mitglieder Leserecht darauf.
 */

export const chatRouter = sicher(Router());

chatRouter.get('/', requireAuth, async (req: AuthRequest, res) => {
  const { rows } = await pool.query<{
    id: string;
    art: 'direkt' | 'gruppe';
    titel: string | null;
    letzte: string | null;
    letzte_zeit: string | null;
    ungelesen: string;
    mitglieder: Array<{ id: number; name: string; email: string }>;
  }>(
    `SELECT c.id, c.art, c.titel,
            (SELECT n.text FROM chat_nachrichten n WHERE n.chat_id = c.id ORDER BY n.created_at DESC LIMIT 1) AS letzte,
            (SELECT n.created_at FROM chat_nachrichten n WHERE n.chat_id = c.id ORDER BY n.created_at DESC LIMIT 1) AS letzte_zeit,
            (SELECT count(*) FROM chat_nachrichten n
               WHERE n.chat_id = c.id AND n.created_at > COALESCE(m.last_read_at, c.created_at)
                 AND n.user_id <> $1) AS ungelesen,
            (SELECT json_agg(json_build_object('id', u.id, 'name', u.name, 'email', u.email) ORDER BY u.name)
               FROM chat_mitglieder m2 JOIN users u ON u.id = m2.user_id WHERE m2.chat_id = c.id) AS mitglieder
       FROM chats c
       JOIN chat_mitglieder m ON m.chat_id = c.id AND m.user_id = $1
      ORDER BY COALESCE(
        (SELECT n.created_at FROM chat_nachrichten n WHERE n.chat_id = c.id ORDER BY n.created_at DESC LIMIT 1),
        c.created_at) DESC`,
    [req.userId],
  );
  res.json({
    chats: rows.map((r) => ({
      id: r.id,
      art: r.art,
      titel: r.titel,
      letzte: r.letzte,
      letzteZeit: r.letzte_zeit,
      ungelesen: Number(r.ungelesen),
      mitglieder: r.mitglieder ?? [],
    })),
  });
});

chatRouter.post('/', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      mitglieder: z.array(z.number().int()).min(1).max(50),
      titel: z.string().max(120).nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', 'Mindestens ein Mitglied angeben.');
    return;
  }
  const andere = [...new Set(parsed.data.mitglieder.filter((id) => id !== req.userId))];
  if (!andere.length) {
    fail(res, 400, 'invalid-input', 'Ein Chat braucht ein Gegenüber.');
    return;
  }
  const vorhandene = await pool.query<{ id: string }>('SELECT id FROM users WHERE id = ANY($1::int[])', [andere]);
  if (vorhandene.rows.length !== andere.length) {
    fail(res, 400, 'invalid-input', 'Unbekannter Nutzer.');
    return;
  }

  if (andere.length === 1) {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT c.id FROM chats c
        WHERE c.art = 'direkt'
          AND EXISTS (SELECT 1 FROM chat_mitglieder a WHERE a.chat_id = c.id AND a.user_id = $1)
          AND EXISTS (SELECT 1 FROM chat_mitglieder b WHERE b.chat_id = c.id AND b.user_id = $2)
          AND (SELECT count(*) FROM chat_mitglieder m WHERE m.chat_id = c.id) = 2`,
      [req.userId, andere[0]],
    );
    if (rows[0]) {
      res.json({ id: rows[0].id, neu: false });
      return;
    }
  }

  const id = crypto.randomUUID();
  const art = andere.length === 1 ? 'direkt' : 'gruppe';
  await pool.query('INSERT INTO chats (id, art, titel, created_by) VALUES ($1,$2,$3,$4)', [
    id,
    art,
    art === 'gruppe' ? parsed.data.titel ?? 'Gruppe' : null,
    req.userId,
  ]);
  const mitglieder = [req.userId!, ...andere];
  await pool.query(
    `INSERT INTO chat_mitglieder (chat_id, user_id)
     SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
    [id, mitglieder],
  );
  res.status(201).json({ id, neu: true });
});

/** Mitgliedschaft prüfen; liefert die Mitgliederliste oder null. */
async function mitglieder(chatId: string, userId: number): Promise<number[] | null> {
  const { rows } = await pool.query<{ user_id: number }>(
    'SELECT user_id FROM chat_mitglieder WHERE chat_id = $1',
    [chatId],
  );
  const ids = rows.map((r) => r.user_id);
  return ids.includes(userId) ? ids : null;
}

chatRouter.get('/:id', requireAuth, async (req: AuthRequest, res) => {
  const ids = await mitglieder(req.params.id, req.userId!);
  if (!ids) {
    fail(res, 404, 'not-found', 'Chat nicht gefunden.');
    return;
  }
  const seit = req.query.seit ? new Date(String(req.query.seit)) : null;
  const nachrichten = await pool.query<{
    id: string;
    text: string;
    created_at: string;
    user_id: number;
    name: string;
    node_id: string | null;
    node_name: string | null;
  }>(
    `SELECT n.id, n.text, n.created_at, n.user_id, u.name, n.node_id, d.name AS node_name
       FROM chat_nachrichten n
       JOIN users u ON u.id = n.user_id
       LEFT JOIN nodes d ON d.id = n.node_id
      WHERE n.chat_id = $1 ${seit ? 'AND n.created_at > $2' : ''}
      ORDER BY n.created_at ASC
      LIMIT 500`,
    seit ? [req.params.id, seit.toISOString()] : [req.params.id],
  );
  await pool.query('UPDATE chat_mitglieder SET last_read_at = now() WHERE chat_id = $1 AND user_id = $2', [
    req.params.id,
    req.userId,
  ]);
  res.json({
    nachrichten: nachrichten.rows.map((n) => ({
      id: n.id,
      text: n.text,
      zeit: new Date(n.created_at).toISOString(),
      userId: n.user_id,
      name: n.name,
      datei: n.node_id ? { id: n.node_id, name: n.node_name ?? 'Datei' } : null,
    })),
  });
});

chatRouter.post('/:id/nachricht', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      text: z.string().max(4000).default(''),
      nodeId: z.string().uuid().nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  const ids = await mitglieder(req.params.id, req.userId!);
  if (!ids) {
    fail(res, 404, 'not-found', 'Chat nicht gefunden.');
    return;
  }
  const text = parsed.data.text.trim();
  const nodeId = parsed.data.nodeId ?? null;
  if (!text && !nodeId) {
    fail(res, 400, 'invalid-input', 'Nachricht ist leer.');
    return;
  }

  if (nodeId) {
    const zugriff = await nodeAccess(nodeId, req.userId!);
    if (!zugriff || !canWrite(zugriff)) {
      fail(res, 403, 'forbidden', 'Diese Datei darfst du nicht weitergeben.');
      return;
    }
    // Alle anderen Mitglieder bekommen Leserecht, damit der Anhang für sie öffnet.
    const { rows } = await pool.query<{ owner_id: number }>('SELECT owner_id FROM nodes WHERE id = $1', [nodeId]);
    const eigentuemer = rows[0]?.owner_id;
    for (const mitglied of ids.filter((m) => m !== req.userId && m !== eigentuemer)) {
      await pool.query(
        `INSERT INTO shares (node_id, user_id, permission) VALUES ($1,$2,'view')
         ON CONFLICT (node_id, user_id) DO NOTHING`,
        [nodeId, mitglied],
      );
    }
  }

  const id = crypto.randomUUID();
  const { rows } = await pool.query<{ created_at: string }>(
    `INSERT INTO chat_nachrichten (id, chat_id, user_id, text, node_id)
     VALUES ($1,$2,$3,$4,$5) RETURNING created_at`,
    [id, req.params.id, req.userId, text, nodeId],
  );
  await pool.query('UPDATE chat_mitglieder SET last_read_at = now() WHERE chat_id = $1 AND user_id = $2', [
    req.params.id,
    req.userId,
  ]);
  res.status(201).json({ id, zeit: new Date(rows[0].created_at).toISOString() });
});

chatRouter.post('/:id/mitglieder', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z.object({ userId: z.number().int() }).safeParse(req.body);
  const ids = await mitglieder(req.params.id, req.userId!);
  if (!parsed.success || !ids) {
    fail(res, 400, 'invalid-input', 'Chat oder Nutzer fehlt.');
    return;
  }
  const chat = await pool.query<{ art: string }>('SELECT art FROM chats WHERE id = $1', [req.params.id]);
  if (chat.rows[0]?.art !== 'gruppe') {
    fail(res, 400, 'invalid-input', 'Nur Gruppen lassen sich erweitern.');
    return;
  }
  await pool.query(
    'INSERT INTO chat_mitglieder (chat_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [req.params.id, parsed.data.userId],
  );
  await pool.query(`UPDATE chats SET art = 'gruppe' WHERE id = $1`, [req.params.id]);
  res.json({ ok: true });
});

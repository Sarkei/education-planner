import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db';
import { fail, requireAuth, type AuthRequest } from './guards';
import { sicher } from './async-router';

/**
 * Ansichtszustand je Konto: aufgeklappte Ordner, gewählter Ordner, offene
 * Dokumente.
 *
 * Warum in der Datenbank und nicht im Browser: Tim beginnt am Laptop mit einem
 * PDF und will am Handy genau dort weiterlesen. `localStorage` gilt nur für ein
 * Gerät, deshalb liegt derselbe Zustand hier pro Nutzer.
 *
 * Letzter Schreibvorgang gewinnt. Bei zwei gleichzeitig arbeitenden Geräten
 * überschreibt also das zuletzt bediente die Ansicht des anderen — bewusst so:
 * der Server führt keine Sitzungen zusammen, und ein Konflikt wäre für eine
 * Ansicht ohne Datenverlust nicht hilfreich.
 */

const reiter = z.object({ id: z.string().max(300), name: z.string().max(300) });

export const zustandSchema = z.object({
  expanded: z.array(z.string().max(300)).max(500).default([]),
  ordner: z.string().max(300).nullable().default(null),
  reiter: z.array(reiter).max(50).default([]),
  aktiv: z.string().max(300).nullable().default(null),
  split: z.boolean().default(false),
  zweite: z.string().max(300).nullable().default(null),
  seite: z.boolean().default(true),
  chat: z.boolean().default(false),
});

export type AnsichtZustand = z.infer<typeof zustandSchema>;

export const zustandRouter = sicher(Router());

let bereit: Promise<void> | null = null;

/** Tabelle einmal anlegen — gleiches Muster wie die Push-Einstellungen. */
function sicherBereit(): Promise<void> {
  bereit ??= pool
    .query(
      `create table if not exists ansicht_zustand (
         nutzer_id integer primary key references users(id) on delete cascade,
         daten jsonb not null,
         stand bigint not null default 0,
         geaendert_am timestamptz not null default now()
       )`,
    )
    .then(() => undefined);
  return bereit;
}

zustandRouter.get('/zustand', requireAuth, async (req, res) => {
  const auth = req as AuthRequest;
  await sicherBereit();
  const r = await pool.query<{ daten: unknown; stand: string }>(
    'select daten, stand from ansicht_zustand where nutzer_id = $1',
    [auth.userId],
  );
  const zeile = r.rows[0];
  res.json({ zustand: zeile ? zeile.daten : null, stand: zeile ? Number(zeile.stand) : 0 });
});

zustandRouter.put('/zustand', requireAuth, async (req, res) => {
  const auth = req as AuthRequest;
  const gelesen = zustandSchema.safeParse((req.body as { zustand?: unknown })?.zustand ?? req.body);
  if (!gelesen.success) {
    fail(res, 400, 'invalid', 'Der Ansichtszustand ist unvollständig.');
    return;
  }
  await sicherBereit();
  const stand = Date.now();
  await pool.query(
    `insert into ansicht_zustand (nutzer_id, daten, stand, geaendert_am)
     values ($1, $2::jsonb, $3, now())
     on conflict (nutzer_id) do update
        set daten = excluded.daten, stand = excluded.stand, geaendert_am = now()`,
    [auth.userId, JSON.stringify(gelesen.data), stand],
  );
  res.json({ ok: true, stand });
});

import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db';
import { fail, requireAuth, type AuthRequest } from './guards';
import { sicher } from './async-router';

/**
 * Notenbereich: Schuljahr → Fach → Einzelnote.
 *
 * Zwei Systeme, weil Ausbildung und Studium anders rechnen:
 * - `noten`: 1,0 bis 6,0 (kleiner ist besser),
 * - `punkte`: 0 bis 15 (größer ist besser), umgerechnet mit Note = 1 + (15 − Punkte) / 3.
 */

export const notenRouter = sicher(Router());

export function punkteZuNote(punkte: number): number {
  return Math.min(6, Math.max(1, 1 + (15 - punkte) / 3));
}

type Jahr = { id: number; name: string; system: 'noten' | 'punkte'; von: string | null; bis: string | null };
type Fach = { id: number; name: string; position: number };
type Note = {
  id: number;
  fachId: number;
  titel: string;
  art: string;
  wert: number;
  gewicht: number;
  datum: string | null;
  notiz: string | null;
};

function noteInSystem(wert: number, system: 'noten' | 'punkte'): number {
  return system === 'punkte' ? punkteZuNote(wert) : wert;
}

function schnitt(noten: Note[], system: 'noten' | 'punkte'): number | null {
  const summe = noten.reduce((s, n) => s + Number(n.gewicht), 0);
  if (!summe) return null;
  const gewichtet = noten.reduce((s, n) => s + noteInSystem(Number(n.wert), system) * Number(n.gewicht), 0);
  return Math.round((gewichtet / summe) * 100) / 100;
}

notenRouter.get('/', requireAuth, async (req: AuthRequest, res) => {
  const jahre = await pool.query<Jahr>(
    'SELECT id, name, system, von, bis FROM schuljahre WHERE user_id = $1 ORDER BY von DESC NULLS LAST, id DESC',
    [req.userId],
  );
  if (!jahre.rows.length) {
    res.json({ jahre: [] });
    return;
  }
  const ids = jahre.rows.map((j) => j.id);
  const faecher = await pool.query<Fach & { schuljahr_id: number }>(
    'SELECT id, schuljahr_id, name, position FROM faecher WHERE schuljahr_id = ANY($1::int[]) ORDER BY position, name',
    [ids],
  );
  const fachIds = faecher.rows.map((f) => f.id);
  const noten = fachIds.length
    ? await pool.query<Note & { fach_id: number }>(
        `SELECT id, fach_id, titel, art, wert::float8 AS wert, gewicht::float8 AS gewicht, datum, notiz
           FROM noten WHERE fach_id = ANY($1::int[]) ORDER BY datum NULLS LAST, id`,
        [fachIds],
      )
    : { rows: [] as Array<Note & { fach_id: number }> };

  res.json({
    jahre: jahre.rows.map((jahr) => {
      const eigeneFaecher = faecher.rows.filter((f) => f.schuljahr_id === jahr.id);
      const alleNoten = noten.rows.filter((n) => eigeneFaecher.some((f) => f.id === n.fach_id));
      return {
        ...jahr,
        schnitt: schnitt(alleNoten, jahr.system),
        faecher: eigeneFaecher.map((fach) => {
          const fachNoten = noten.rows.filter((n) => n.fach_id === fach.id);
          return {
            id: fach.id,
            name: fach.name,
            position: fach.position,
            schnitt: schnitt(fachNoten, jahr.system),
            noten: fachNoten.map((n) => ({
              id: n.id,
              titel: n.titel,
              art: n.art,
              wert: n.wert,
              gewicht: n.gewicht,
              datum: n.datum,
              notiz: n.notiz,
            })),
          };
        }),
      };
    }),
  });
});

const jahrSchema = z.object({
  name: z.string().min(1).max(80),
  system: z.enum(['noten', 'punkte']).default('noten'),
  von: z.string().max(10).nullable().optional(),
  bis: z.string().max(10).nullable().optional(),
});

notenRouter.post('/jahre', requireAuth, async (req: AuthRequest, res) => {
  const parsed = jahrSchema.safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO schuljahre (user_id, name, system, von, bis) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [req.userId, parsed.data.name, parsed.data.system, parsed.data.von ?? null, parsed.data.bis ?? null],
  );
  res.status(201).json({ id: rows[0].id });
});

/** Schuljahr gehört dem Nutzer? Liefert die ID oder null. */
async function eigenesJahr(userId: number, id: number): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM schuljahre WHERE id = $1 AND user_id = $2', [id, userId]);
  return Boolean(rowCount);
}

async function fachGehoertNutzer(userId: number, fachId: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM faecher f JOIN schuljahre j ON j.id = f.schuljahr_id WHERE f.id = $1 AND j.user_id = $2`,
    [fachId, userId],
  );
  return Boolean(rowCount);
}

notenRouter.patch('/jahre/:id', requireAuth, async (req: AuthRequest, res) => {
  const parsed = jahrSchema.partial().safeParse(req.body);
  const id = Number(req.params.id);
  if (!parsed.success || !(await eigenesJahr(req.userId!, id))) {
    fail(res, 404, 'not-found', 'Schuljahr nicht gefunden.');
    return;
  }
  const felder = Object.entries(parsed.data).filter(([, wert]) => wert !== undefined);
  if (felder.length) {
    await pool.query(
      `UPDATE schuljahre SET ${felder.map(([k], i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [id, ...felder.map(([, v]) => v)],
    );
  }
  res.json({ ok: true });
});

notenRouter.delete('/jahre/:id', requireAuth, async (req: AuthRequest, res) => {
  await pool.query('DELETE FROM schuljahre WHERE id = $1 AND user_id = $2', [Number(req.params.id), req.userId]);
  res.status(204).end();
});

notenRouter.post('/faecher', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({ schuljahrId: z.number().int(), name: z.string().min(1).max(80) })
    .safeParse(req.body);
  if (!parsed.success || !(await eigenesJahr(req.userId!, parsed.data.schuljahrId))) {
    fail(res, 400, 'invalid-input', 'Schuljahr oder Name fehlt.');
    return;
  }
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO faecher (schuljahr_id, name, position)
     VALUES ($1,$2, coalesce((select max(position)+1 from faecher where schuljahr_id = $1), 0)) RETURNING id`,
    [parsed.data.schuljahrId, parsed.data.name],
  );
  res.status(201).json({ id: rows[0].id });
});

notenRouter.patch('/faecher/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ name: z.string().min(1).max(80) }).safeParse(req.body);
  if (!parsed.success || !(await fachGehoertNutzer(req.userId!, id))) {
    fail(res, 404, 'not-found', 'Fach nicht gefunden.');
    return;
  }
  await pool.query('UPDATE faecher SET name = $2 WHERE id = $1', [id, parsed.data.name]);
  res.json({ ok: true });
});

notenRouter.delete('/faecher/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!(await fachGehoertNutzer(req.userId!, id))) {
    fail(res, 404, 'not-found', 'Fach nicht gefunden.');
    return;
  }
  await pool.query('DELETE FROM faecher WHERE id = $1', [id]);
  res.status(204).end();
});

const noteSchema = z.object({
  fachId: z.number().int(),
  titel: z.string().min(1).max(120),
  art: z.string().max(40).default('sonstig'),
  wert: z.number(),
  gewicht: z.number().positive().max(20).default(1),
  datum: z.string().max(10).nullable().optional(),
  notiz: z.string().max(2000).nullable().optional(),
});

notenRouter.post('/eintraege', requireAuth, async (req: AuthRequest, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success || !(await fachGehoertNutzer(req.userId!, parsed.data.fachId))) {
    fail(res, 400, 'invalid-input', 'Fach oder Wert fehlt.');
    return;
  }
  const d = parsed.data;
  const fach = await pool.query<{ system: string }>(
    `SELECT j.system FROM faecher f JOIN schuljahre j ON j.id = f.schuljahr_id WHERE f.id = $1`,
    [d.fachId],
  );
  const system = (fach.rows[0]?.system || 'noten') as 'noten' | 'punkte';
  const grenze = system === 'punkte' ? 15 : 6;
  if (d.wert < 0 || d.wert > grenze) {
    fail(res, 400, 'invalid-input', `Wert muss zwischen 0 und ${grenze} liegen.`);
    return;
  }
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO noten (fach_id, titel, art, wert, gewicht, datum, notiz)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [d.fachId, d.titel, d.art, d.wert, d.gewicht, d.datum ?? null, d.notiz ?? null],
  );
  res.status(201).json({ id: rows[0].id });
});

notenRouter.patch('/eintraege/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await pool.query(
    `SELECT 1 FROM noten n JOIN faecher f ON f.id = n.fach_id JOIN schuljahre j ON j.id = f.schuljahr_id
      WHERE n.id = $1 AND j.user_id = $2`,
    [id, req.userId],
  );
  if (!rowCount) {
    fail(res, 404, 'not-found', 'Note nicht gefunden.');
    return;
  }
  const parsed = noteSchema.partial().omit({ fachId: true }).safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  const felder = Object.entries(parsed.data).filter(([, wert]) => wert !== undefined);
  if (felder.length) {
    await pool.query(
      `UPDATE noten SET ${felder.map(([k], i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [id, ...felder.map(([, v]) => v)],
    );
  }
  res.json({ ok: true });
});

notenRouter.delete('/eintraege/:id', requireAuth, async (req: AuthRequest, res) => {
  await pool.query(
    `DELETE FROM noten n USING faecher f, schuljahre j
      WHERE n.fach_id = f.id AND f.schuljahr_id = j.id AND n.id = $1 AND j.user_id = $2`,
    [Number(req.params.id), req.userId],
  );
  res.status(204).end();
});

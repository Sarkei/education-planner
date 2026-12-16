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
/** Prüfungstyp je Schuljahr: Name und feste Gewichtung, z. B. Schulaufgabe 1, Ex 0,5. */
export type Pruefungstyp = { id: number; name: string; gewicht: number };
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
  const typen = await pool.query<Pruefungstyp & { schuljahr_id: number }>(
    'SELECT id, schuljahr_id, name, gewicht::float8 AS gewicht FROM pruefungstypen WHERE schuljahr_id = ANY($1::int[]) ORDER BY position, name',
    [ids],
  );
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
  /* Lehrkräfte und die im Fach geltenden Prüfungstypen (seit 3.4.0). */
  const lehrer = fachIds.length
    ? await pool.query<{ fach_id: number; name: string }>(
        'SELECT fach_id, name FROM fach_lehrer WHERE fach_id = ANY($1::int[]) ORDER BY position, id',
        [fachIds],
      )
    : { rows: [] as Array<{ fach_id: number; name: string }> };
  const fachTypen = fachIds.length
    ? await pool.query<{ fach_id: number; name: string }>(
        `SELECT ft.fach_id, t.name
           FROM fach_typen ft JOIN pruefungstypen t ON t.id = ft.typ_id
          WHERE ft.fach_id = ANY($1::int[]) ORDER BY t.position, t.name`,
        [fachIds],
      )
    : { rows: [] as Array<{ fach_id: number; name: string }> };

  res.json({
    jahre: jahre.rows.map((jahr) => {
      const eigeneFaecher = faecher.rows.filter((f) => f.schuljahr_id === jahr.id);
      const alleNoten = noten.rows.filter((n) => eigeneFaecher.some((f) => f.id === n.fach_id));
      return {
        ...jahr,
        schnitt: schnitt(alleNoten, jahr.system),
        typen: typen.rows
          .filter((t) => t.schuljahr_id === jahr.id)
          .map((t) => ({ id: t.id, name: t.name, gewicht: t.gewicht })),
        faecher: eigeneFaecher.map((fach) => {
          const fachNoten = noten.rows.filter((n) => n.fach_id === fach.id);
          return {
            id: fach.id,
            name: fach.name,
            position: fach.position,
            schnitt: schnitt(fachNoten, jahr.system),
            lehrer: lehrer.rows.filter((l) => l.fach_id === fach.id).map((l) => l.name),
            typen: fachTypen.rows.filter((t) => t.fach_id === fach.id).map((t) => t.name),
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

/**
 * Gewicht aus dem Prüfungstyp, wenn die Bezeichnung einem Typ des Schuljahrs
 * entspricht. Der Typ bestimmt die Gewichtung — sie steht damit für alle Noten
 * desselben Typs gleich und wird beim Eintragen nicht mehr frei gewählt.
 */
async function gewichtAusTyp(fachId: number, art: string): Promise<number | null> {
  const { rows } = await pool.query<{ gewicht: number }>(
    `SELECT t.gewicht::float8 AS gewicht
       FROM pruefungstypen t
       JOIN faecher f ON f.schuljahr_id = t.schuljahr_id
      WHERE f.id = $1 AND lower(t.name) = lower($2)`,
    [fachId, art],
  );
  return rows[0]?.gewicht ?? null;
}

/* --- Prüfungstypen: je Schuljahr eigene Namen und Gewichtungen --- */

const typSchema = z.object({
  schuljahrId: z.number().int(),
  name: z.string().min(1).max(40),
  gewicht: z.number().positive().max(20).default(1),
});

notenRouter.post('/typen', requireAuth, async (req: AuthRequest, res) => {
  const parsed = typSchema.safeParse(req.body);
  if (!parsed.success || !(await eigenesJahr(req.userId!, parsed.data.schuljahrId))) {
    fail(res, 400, 'invalid-input', 'Schuljahr oder Name fehlt.');
    return;
  }
  try {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO pruefungstypen (schuljahr_id, name, gewicht, position)
       VALUES ($1,$2,$3, coalesce((select max(position)+1 from pruefungstypen where schuljahr_id = $1), 0))
       RETURNING id`,
      [parsed.data.schuljahrId, parsed.data.name.trim(), parsed.data.gewicht],
    );
    res.status(201).json({ id: rows[0].id });
  } catch (e) {
    // unique (schuljahr_id, name)
    if (String(e).includes('duplicate key')) {
      fail(res, 409, 'doppelt', 'Diesen Prüfungstyp gibt es in dem Schuljahr schon.');
      return;
    }
    throw e;
  }
});

notenRouter.patch('/typen/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({ name: z.string().min(1).max(40).optional(), gewicht: z.number().positive().max(20).optional() })
    .safeParse(req.body);
  const alt = await pool.query<{ name: string; schuljahr_id: number }>(
    `SELECT t.name, t.schuljahr_id FROM pruefungstypen t
       JOIN schuljahre j ON j.id = t.schuljahr_id
      WHERE t.id = $1 AND j.user_id = $2`,
    [id, req.userId],
  );
  if (!parsed.success || !alt.rowCount) {
    fail(res, 404, 'not-found', 'Prüfungstyp nicht gefunden.');
    return;
  }
  const vorher = alt.rows[0];
  const name = parsed.data.name?.trim() ?? vorher.name;
  const gewicht = parsed.data.gewicht ?? null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE pruefungstypen SET name = $2, gewicht = coalesce($3, gewicht) WHERE id = $1',
      [id, name, gewicht],
    );
    /*
     * Der Typ ist die Quelle der Gewichtung: bestehende Noten dieses Typs
     * übernehmen den neuen Namen und das neue Gewicht. Sonst stünde im
     * Schnitt eine andere Gewichtung als im Typ.
     */
    await client.query(
      `UPDATE noten n SET art = $3, gewicht = coalesce($4, n.gewicht)
         FROM faecher f
        WHERE n.fach_id = f.id AND f.schuljahr_id = $1 AND lower(n.art) = lower($2)`,
      [vorher.schuljahr_id, vorher.name, name, gewicht],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  res.json({ ok: true });
});

notenRouter.delete('/typen/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  // Noten bleiben stehen: sie behalten ihren Namen und ihre Gewichtung.
  await pool.query(
    `DELETE FROM pruefungstypen t USING schuljahre j
      WHERE t.schuljahr_id = j.id AND t.id = $1 AND j.user_id = $2`,
    [id, req.userId],
  );
  res.status(204).end();
});

const planSchema = z.object({
  typen: z
    .array(
      z.object({
        id: z.number().int().nullable().optional(),
        name: z.string().min(1).max(40),
        gewicht: z.number().positive().max(20),
      }),
    )
    .max(30),
  faecher: z
    .array(
      z.object({
        id: z.number().int().nullable().optional(),
        name: z.string().min(1).max(80),
        lehrer: z.array(z.string().min(1).max(80)).max(12).default([]),
        typen: z.array(z.string().min(1).max(40)).max(20).default([]),
      }),
    )
    .max(80),
});

/**
 * Das Schuljahr auf einmal: Prüfungstypen mit Gewichtung, Fächer mit Lehrkräften
 * und der Auswahl, welche Typen im Fach gelten. Ein Aufruf, eine Transaktion —
 * der Bearbeiten-Dialog schickt seinen ganzen Stand statt einzelner Felder.
 *
 * Was in der Liste fehlt, wird entfernt: ein Fach nimmt seine Noten mit (die
 * Oberfläche fragt vorher nach), ein Typ lässt sie stehen. Typen werden über
 * ihren Namen zugeordnet, damit ein neu angelegter Typ im selben Aufruf schon
 * an einem Fach hängen kann.
 */
notenRouter.put('/jahre/:id/plan', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  if (!(await eigenesJahr(req.userId!, id))) {
    fail(res, 404, 'not-found', 'Schuljahr nicht gefunden.');
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const altTypen = await client.query<{ id: number; name: string }>(
      'SELECT id, name FROM pruefungstypen WHERE schuljahr_id = $1',
      [id],
    );
    const altFaecher = await client.query<{ id: number }>('SELECT id FROM faecher WHERE schuljahr_id = $1', [id]);
    const typDa = new Set(altTypen.rows.map((t) => t.id));
    const fachDa = new Set(altFaecher.rows.map((f) => f.id));

    /* 1. Prüfungstypen. Der Name ist der Schlüssel der Noten, deshalb ziehen
     *    Umbenennungen und neue Gewichte die bestehenden Noten mit. */
    const typBleibt = new Set<number>();
    for (const typ of parsed.data.typen) {
      const name = typ.name.trim();
      if (typ.id != null && typDa.has(typ.id)) {
        const vorher = altTypen.rows.find((t) => t.id === typ.id);
        await client.query('UPDATE pruefungstypen SET name = $2, gewicht = $3 WHERE id = $1', [
          typ.id,
          name,
          typ.gewicht,
        ]);
        await client.query(
          `UPDATE noten n SET art = $3, gewicht = $4
             FROM faecher f
            WHERE n.fach_id = f.id AND f.schuljahr_id = $1 AND lower(n.art) = lower($2)`,
          [id, vorher?.name ?? name, name, typ.gewicht],
        );
        typBleibt.add(typ.id);
      } else {
        const neu = await client.query<{ id: number }>(
          `INSERT INTO pruefungstypen (schuljahr_id, name, gewicht, position)
           VALUES ($1,$2,$3, coalesce((select max(position)+1 from pruefungstypen where schuljahr_id = $1), 0))
           RETURNING id`,
          [id, name, typ.gewicht],
        );
        typBleibt.add(neu.rows[0].id);
      }
    }
    for (const alt of altTypen.rows) {
      if (!typBleibt.has(alt.id)) await client.query('DELETE FROM pruefungstypen WHERE id = $1', [alt.id]);
    }
    const jetzt = await client.query<{ id: number; name: string }>(
      'SELECT id, name FROM pruefungstypen WHERE schuljahr_id = $1',
      [id],
    );
    const typNachName = new Map(jetzt.rows.map((t) => [t.name.toLowerCase(), t.id]));

    /* 2. Fächer mit Lehrkräften und Typauswahl. */
    const fachBleibt = new Set<number>();
    for (const fach of parsed.data.faecher) {
      const name = fach.name.trim();
      let fachId: number;
      if (fach.id != null && fachDa.has(fach.id)) {
        fachId = fach.id;
        await client.query('UPDATE faecher SET name = $2 WHERE id = $1', [fachId, name]);
      } else {
        const neu = await client.query<{ id: number }>(
          `INSERT INTO faecher (schuljahr_id, name, position)
           VALUES ($1,$2, coalesce((select max(position)+1 from faecher where schuljahr_id = $1), 0))
           RETURNING id`,
          [id, name],
        );
        fachId = neu.rows[0].id;
      }
      fachBleibt.add(fachId);

      await client.query('DELETE FROM fach_lehrer WHERE fach_id = $1', [fachId]);
      let position = 0;
      for (const lehrer of fach.lehrer) {
        const wer = lehrer.trim();
        if (!wer) continue;
        await client.query('INSERT INTO fach_lehrer (fach_id, name, position) VALUES ($1,$2,$3)', [
          fachId,
          wer,
          position++,
        ]);
      }

      await client.query('DELETE FROM fach_typen WHERE fach_id = $1', [fachId]);
      for (const typName of fach.typen) {
        const typId = typNachName.get(typName.trim().toLowerCase());
        if (!typId) continue;
        await client.query('INSERT INTO fach_typen (fach_id, typ_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
          fachId,
          typId,
        ]);
      }
    }
    for (const alt of altFaecher.rows) {
      if (!fachBleibt.has(alt.id)) await client.query('DELETE FROM faecher WHERE id = $1', [alt.id]);
    }

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    if (String(e).includes('duplicate key')) {
      fail(res, 409, 'doppelt', 'Diesen Namen gibt es im Schuljahr schon.');
      return;
    }
    throw e;
  } finally {
    client.release();
  }
  res.json({ ok: true });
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
  // Gibt es einen Prüfungstyp dieses Namens, gilt dessen Gewichtung.
  const ausTyp = await gewichtAusTyp(d.fachId, d.art);
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO noten (fach_id, titel, art, wert, gewicht, datum, notiz)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [d.fachId, d.titel, d.art, d.wert, ausTyp ?? d.gewicht, d.datum ?? null, d.notiz ?? null],
  );
  res.status(201).json({ id: rows[0].id });
});

notenRouter.patch('/eintraege/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const eigen = await pool.query<{ fach_id: number }>(
    `SELECT n.fach_id FROM noten n JOIN faecher f ON f.id = n.fach_id JOIN schuljahre j ON j.id = f.schuljahr_id
      WHERE n.id = $1 AND j.user_id = $2`,
    [id, req.userId],
  );
  if (!eigen.rowCount) {
    fail(res, 404, 'not-found', 'Note nicht gefunden.');
    return;
  }
  const parsed = noteSchema.partial().omit({ fachId: true }).safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  // Neuer Prüfungstyp heißt neue Gewichtung — die kommt vom Typ, nicht aus dem Formular.
  if (parsed.data.art) {
    const ausTyp = await gewichtAusTyp(eigen.rows[0].fach_id, parsed.data.art);
    if (ausTyp !== null) parsed.data.gewicht = ausTyp;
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

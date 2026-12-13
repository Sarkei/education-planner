import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool } from './db';
import { fail, requireAuth, type AuthRequest } from './guards';
import { sicher } from './async-router';
import { stundenplanFuer, zugangStand } from './untis';

export { berlinIso } from './zeit';

/**
 * Kalender des Education Planners.
 *
 * Zwei Quellen laufen zusammen:
 * - eigene Einträge in `termine` (Termine, Prüfungen, Berichtsheft-Abgaben),
 * - der live gelesene WebUntis-Stundenplan samt Prüfungen.
 *
 * Aus beiden wird ein iCal-Feed gebaut, den Google Kalender abonnieren kann.
 * Der Feed hängt an einem Token je Nutzer, nicht am Login — Google ruft ihn
 * ohne Sitzung ab.
 */

export type Eintrag = {
  id: string;
  titel: string;
  art: 'termin' | 'pruefung' | 'berichtsheft' | 'stunde';
  fach: string | null;
  ort: string | null;
  notiz: string | null;
  start: string;
  ende: string | null;
  ganztaegig: boolean;
  quelle: 'manuell' | 'webuntis';
  code?: string;
};

/* ------------------------------------------------------------------ */
/* Eigene Termine                                                      */
/* ------------------------------------------------------------------ */

async function eigeneTermine(userId: number, von: Date, bis: Date): Promise<Eintrag[]> {
  const { rows } = await pool.query<{
    id: string;
    titel: string;
    art: Eintrag['art'];
    fach: string | null;
    ort: string | null;
    notiz: string | null;
    start: string;
    ende: string | null;
    ganztaegig: boolean;
  }>(
    `SELECT id, titel, art, fach, ort, notiz, start, ende, ganztaegig
       FROM termine
      WHERE user_id = $1 AND start >= $2 AND start <= $3
      ORDER BY start`,
    [userId, von.toISOString(), bis.toISOString()],
  );
  return rows.map((r) => ({
    id: r.id,
    titel: r.titel,
    art: r.art,
    fach: r.fach,
    ort: r.ort,
    notiz: r.notiz,
    start: new Date(r.start).toISOString(),
    ende: r.ende ? new Date(r.ende).toISOString() : null,
    ganztaegig: r.ganztaegig,
    quelle: 'manuell' as const,
  }));
}

async function alleEintraege(userId: number, von: Date, bis: Date): Promise<Eintrag[]> {
  const [eigen, plan] = await Promise.all([
    eigeneTermine(userId, von, bis),
    stundenplanFuer(userId, von, bis).catch((e) => {
      console.error('[webuntis]', (e as Error).message);
      return [] as Eintrag[];
    }),
  ]);
  return [...eigen, ...plan].sort((a, b) => a.start.localeCompare(b.start));
}

/* ------------------------------------------------------------------ */
/* iCal                                                                */
/* ------------------------------------------------------------------ */

function icalText(wert: string): string {
  return wert
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Zeilen nach RFC 5545 auf 75 Oktette falten. */
function falte(zeile: string): string {
  if (zeile.length <= 74) return zeile;
  const teile: string[] = [zeile.slice(0, 74)];
  let rest = zeile.slice(74);
  while (rest.length > 73) {
    teile.push(` ${rest.slice(0, 73)}`);
    rest = rest.slice(73);
  }
  if (rest.length) teile.push(` ${rest}`);
  return teile.join('\r\n');
}

function berlinLokal(iso: string): string {
  const teile = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  const hol = (art: string) => teile.find((t) => t.type === art)?.value || '00';
  return `${hol('year')}${hol('month')}${hol('day')}T${hol('hour')}${hol('minute')}${hol('second')}`;
}

const VTIMEZONE = `BEGIN:VTIMEZONE
TZID:Europe/Berlin
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE`;

export function icalFeed(name: string, eintraege: Eintrag[]): string {
  const zeilen: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Education Planner//Schule//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icalText(name)}`,
    'X-WR-TIMEZONE:Europe/Berlin',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    ...VTIMEZONE.split('\n'),
  ];
  const stempel = `${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
  for (const e of eintraege) {
    zeilen.push('BEGIN:VEVENT');
    zeilen.push(`UID:${e.id}@education-planner`);
    zeilen.push(`DTSTAMP:${stempel}`);
    if (e.ganztaegig) {
      zeilen.push(`DTSTART;VALUE=DATE:${berlinLokal(e.start).slice(0, 8)}`);
      if (e.ende) zeilen.push(`DTEND;VALUE=DATE:${berlinLokal(e.ende).slice(0, 8)}`);
    } else {
      zeilen.push(`DTSTART;TZID=Europe/Berlin:${berlinLokal(e.start)}`);
      if (e.ende) zeilen.push(`DTEND;TZID=Europe/Berlin:${berlinLokal(e.ende)}`);
    }
    zeilen.push(`SUMMARY:${icalText(e.titel)}`);
    const beschreibung = [e.fach, e.notiz].filter(Boolean).join('\n');
    if (beschreibung) zeilen.push(`DESCRIPTION:${icalText(beschreibung)}`);
    if (e.ort) zeilen.push(`LOCATION:${icalText(e.ort)}`);
    zeilen.push('END:VEVENT');
  }
  zeilen.push('END:VCALENDAR');
  return `${zeilen.map(falte).join('\r\n')}\r\n`;
}

/* ------------------------------------------------------------------ */
/* Routen                                                              */
/* ------------------------------------------------------------------ */

export const termineRouter = sicher(Router());

async function tokenFuer(userId: number): Promise<string | null> {
  const { rows } = await pool.query<{ ical_token: string | null }>('SELECT ical_token FROM users WHERE id = $1', [
    userId,
  ]);
  return rows[0]?.ical_token ?? null;
}

function feedUrl(token: string): string {
  const basis = (process.env.PUBLIC_BASE_URL || 'https://education-planner.nas-timgreen.com').replace(/\/+$/, '');
  return `${basis}/ical/${token}`;
}

termineRouter.get('/', requireAuth, async (req: AuthRequest, res) => {
  const von = req.query.von ? new Date(String(req.query.von)) : new Date(Date.now() - 30 * 864e5);
  const bis = req.query.bis ? new Date(String(req.query.bis)) : new Date(Date.now() + 120 * 864e5);
  if (Number.isNaN(von.getTime()) || Number.isNaN(bis.getTime())) {
    fail(res, 400, 'invalid-input', 'Zeitraum ist ungültig.');
    return;
  }
  const token = await tokenFuer(req.userId!);
  const stand = await zugangStand(req.userId!);
  res.json({
    eintraege: await alleEintraege(req.userId!, von, bis),
    webuntis: stand.verbunden,
    webuntisFehler: stand.fehler,
    feed: token ? { token, url: feedUrl(token) } : null,
  });
});

const terminSchema = z.object({
  titel: z.string().min(1).max(200),
  art: z.enum(['termin', 'pruefung', 'berichtsheft', 'stunde']).default('termin'),
  fach: z.string().max(120).nullable().optional(),
  ort: z.string().max(200).nullable().optional(),
  notiz: z.string().max(4000).nullable().optional(),
  start: z.string().datetime({ offset: true }).or(z.string().datetime()),
  ende: z.string().datetime({ offset: true }).or(z.string().datetime()).nullable().optional(),
  ganztaegig: z.boolean().default(false),
});

termineRouter.post('/', requireAuth, async (req: AuthRequest, res) => {
  const parsed = terminSchema.safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  const d = parsed.data;
  const id = crypto.randomUUID();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO termine (id, user_id, titel, art, fach, ort, notiz, start, ende, ganztaegig)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [id, req.userId, d.titel, d.art, d.fach ?? null, d.ort ?? null, d.notiz ?? null, d.start, d.ende ?? null, d.ganztaegig],
  );
  res.status(201).json({ id: rows[0].id });
});

/** Feed-Adresse anlegen oder zurückgeben. */
termineRouter.post('/feed', requireAuth, async (req: AuthRequest, res) => {
  const bestehend = await tokenFuer(req.userId!);
  if (bestehend) {
    res.json({ token: bestehend, url: feedUrl(bestehend) });
    return;
  }
  const token = crypto.randomBytes(24).toString('base64url');
  await pool.query('UPDATE users SET ical_token = $2 WHERE id = $1', [req.userId, token]);
  res.json({ token, url: feedUrl(token) });
});

/** Neuen Token erzeugen — der alte Link wird damit ungültig. */
termineRouter.post('/feed/neu', requireAuth, async (req: AuthRequest, res) => {
  const token = crypto.randomBytes(24).toString('base64url');
  await pool.query('UPDATE users SET ical_token = $2 WHERE id = $1', [req.userId, token]);
  res.json({ token, url: feedUrl(token) });
});

termineRouter.delete('/feed', requireAuth, async (req: AuthRequest, res) => {
  await pool.query('UPDATE users SET ical_token = null WHERE id = $1', [req.userId]);
  res.status(204).end();
});


termineRouter.patch('/:id', requireAuth, async (req: AuthRequest, res) => {
  const parsed = terminSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  const felder = Object.entries(parsed.data).filter(([, wert]) => wert !== undefined);
  if (!felder.length) {
    res.json({ ok: true });
    return;
  }
  const setzen = felder.map(([name], i) => `${name} = $${i + 3}`).join(', ');
  const werte = felder.map(([, wert]) => wert);
  const { rowCount } = await pool.query(
    `UPDATE termine SET ${setzen} WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.userId, ...werte],
  );
  if (!rowCount) {
    fail(res, 404, 'not-found', 'Termin nicht gefunden.');
    return;
  }
  res.json({ ok: true });
});

termineRouter.delete('/:id', requireAuth, async (req: AuthRequest, res) => {
  await pool.query('DELETE FROM termine WHERE id = $1 AND user_id = $2', [req.params.id, req.userId]);
  res.status(204).end();
});

/** Öffentlicher Feed — Google meldet sich ohne Anmeldung. */
export const icalRouter = sicher(Router());

icalRouter.get('/:token', async (req, res) => {
  const token = String(req.params.token || '');
  if (token.length < 16) {
    res.status(404).send('nicht gefunden');
    return;
  }
  const { rows } = await pool.query<{ id: number; name: string }>(
    'SELECT id, name FROM users WHERE ical_token = $1',
    [token],
  );
  const nutzer = rows[0];
  if (!nutzer) {
    res.status(404).send('nicht gefunden');
    return;
  }
  const von = new Date(Date.now() - 90 * 864e5);
  const bis = new Date(Date.now() + 200 * 864e5);
  try {
    const eintraege = await alleEintraege(nutzer.id, von, bis);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.send(icalFeed(`Education Planner – ${nutzer.name}`, eintraege));
  } catch (e) {
    console.error('[ical]', (e as Error).message);
    res.status(500).send('Feed konnte nicht gebaut werden.');
  }
});

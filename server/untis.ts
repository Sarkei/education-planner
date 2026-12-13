import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db';
import { fail, requireAuth, type AuthRequest } from './guards';
import { sicher } from './async-router';
import { berlinIso, ymd, ymdIso } from './zeit';
import type { Eintrag } from './termine';

/**
 * WebUntis-Zugang je Nutzer.
 *
 * Bis 2.0.2 hing der Stundenplan an Umgebungsvariablen, also an genau einem
 * Konto für den ganzen Server — in der Praxis war damit für alle leer, weil
 * jede Schule und jede Klasse einen eigenen Zugang braucht. Hier gehört der
 * Zugang dem Nutzer: Schule suchen, anmelden, Passwort verschlüsselt ablegen.
 *
 * Das Passwort verlässt den Server nie wieder im Klartext; die API gibt nur
 * Schule, Klasse und Prüfstatus zurück.
 */

/* ------------------------------------------------------------------ */
/* Schlüssel und Verschlüsselung                                       */
/* ------------------------------------------------------------------ */

const SCHLUESSEL_DATEI =
  process.env.UNTIS_KEY_FILE || path.join(process.env.TMP_ROOT || '/data/tmp', '.untis-schluessel');

let schluesselPuffer: Buffer | null = null;

/**
 * Schlüssel für AES-256-GCM: `UNTIS_SECRET` aus der Umgebung, sonst eine
 * zufällige Datei mit 0600. Ohne diesen Schlüssel sind gespeicherte Passwörter
 * nicht lesbar — er gehört deshalb zum `tmp`-Verzeichnis in die Sicherung.
 */
function schluessel(): Buffer {
  if (schluesselPuffer) return schluesselPuffer;
  const env = (process.env.UNTIS_SECRET || '').trim();
  if (env) {
    schluesselPuffer = crypto.createHash('sha256').update(env).digest();
    return schluesselPuffer;
  }
  try {
    const vorhanden = fs.readFileSync(SCHLUESSEL_DATEI);
    if (vorhanden.length >= 32) {
      schluesselPuffer = crypto.createHash('sha256').update(vorhanden).digest();
      return schluesselPuffer;
    }
  } catch {
    /* noch keine Datei — wird unten angelegt */
  }
  const frisch = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(SCHLUESSEL_DATEI), { recursive: true, mode: 0o700 });
  fs.writeFileSync(SCHLUESSEL_DATEI, frisch, { mode: 0o600 });
  schluesselPuffer = crypto.createHash('sha256').update(frisch).digest();
  return schluesselPuffer;
}

function verschluesseln(klar: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', schluessel(), iv);
  const geheim = Buffer.concat([cipher.update(klar, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${geheim.toString('base64')}`;
}

function entschluesseln(geheim: string): string {
  const [version, iv, tag, inhalt] = geheim.split(':');
  if (version !== 'v1' || !iv || !tag || !inhalt) throw new Error('Gespeichertes Passwort ist unlesbar.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', schluessel(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(inhalt, 'base64')), decipher.final()]).toString('utf8');
}

/* ------------------------------------------------------------------ */
/* Datenbank                                                           */
/* ------------------------------------------------------------------ */

export type Zugang = {
  user_id: number;
  server: string;
  schule: string;
  schulname: string | null;
  benutzer: string;
  passwort: string;
  person_id: number | null;
  person_typ: number;
  klasse_id: number | null;
  klasse_name: string | null;
  status: string;
  letzter_fehler: string | null;
  geprueft_at: string | null;
};

const FELDER = `user_id, server, schule, schulname, benutzer, passwort, person_id, person_typ,
                klasse_id, klasse_name, status, letzter_fehler, geprueft_at`;

async function zeile(userId: number): Promise<Zugang | null> {
  const { rows } = await pool.query<Zugang>(
    `SELECT ${FELDER} FROM untis_zugaenge WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

export async function hatZugang(userId: number): Promise<boolean> {
  const z = await zeile(userId);
  return Boolean(z && z.person_id);
}

/**
 * Stand für den Kalender: verbunden? Und wenn der letzte Abruf scheiterte,
 * warum — sonst sieht der Nutzer nur einen leeren Plan ohne Grund.
 */
export async function zugangStand(userId: number): Promise<{ verbunden: boolean; fehler: string | null }> {
  const z = await zeile(userId);
  if (!z || !z.person_id) return { verbunden: false, fehler: null };
  return { verbunden: true, fehler: z.status === 'fehler' ? z.letzter_fehler : null };
}

async function statusSetzen(userId: number, status: string, fehler: string | null): Promise<void> {
  await pool.query(
    `UPDATE untis_zugaenge SET status = $2, letzter_fehler = $3, geprueft_at = now(), updated_at = now()
      WHERE user_id = $1`,
    [userId, status, fehler ? fehler.slice(0, 300) : null],
  );
}

/* ------------------------------------------------------------------ */
/* WebUntis-Protokoll                                                  */
/* ------------------------------------------------------------------ */

const SUCH_URL = 'https://mobile.webuntis.com/ms/schoolquery2';
const CACHE_MS = 10 * 60 * 1000;
const SITZUNG_MS = 20 * 60 * 1000;
const NAMEN_MS = 24 * 60 * 60 * 1000;

type Sitzung = { cookie: string; stand: number; server: string; schule: string; personId: number };
const sitzungen = new Map<number, Sitzung>();
const planCache = new Map<string, { stand: number; eintraege: Eintrag[] }>();
const namenCache = new Map<number, { stand: number; werte: Record<string, Map<number, string>> }>();

export type Schultreffer = {
  server: string;
  schule: string;
  name: string;
  ort: string | null;
};

/** Offene Schulsuche von WebUntis — ohne Zugangsdaten nutzbar. */
export async function schulSuche(suche: string): Promise<Schultreffer[]> {
  const wort = suche.trim();
  if (wort.length < 2) return [];
  const res = await fetch(SUCH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'schulsuche',
      method: 'searchSchool',
      params: [{ search: wort }],
      jsonrpc: '2.0',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const daten = (await res.json()) as {
    result?: { schools?: Array<{ server?: string; loginName?: string; displayName?: string; address?: string }> };
    error?: { message?: string };
  };
  if (daten.error) throw new Error(daten.error.message || 'Schulsuche fehlgeschlagen.');
  return (daten.result?.schools ?? [])
    .filter((s) => s.server && s.loginName)
    .map((s) => ({
      server: String(s.server),
      schule: String(s.loginName),
      name: String(s.displayName || s.loginName),
      ort: s.address ? String(s.address) : null,
    }))
    .slice(0, 20);
}

function basisUrl(server: string): string {
  return `https://${server.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
}

type Fehler = { code?: number; message?: string };

function fehlerText(fehler: Fehler): string {
  const code = Number(fehler.code || 0);
  if (code === -8504) return 'Benutzername oder Passwort stimmt nicht.';
  if (code === -8500 || code === -8501) return 'Schule nicht gefunden — bitte aus der Liste wählen.';
  if (code === -8503) return 'Dieses Konto darf sich nicht über die App anmelden.';
  if (code === -8520) return 'Konto ist gesperrt.';
  if (code === -8525) return 'Sitzung abgelaufen.';
  return fehler.message || 'WebUntis hat die Anfrage abgelehnt.';
}

function cookiesAus(res: Response): string {
  const kopf = res.headers as unknown as { getSetCookie?: () => string[] };
  const liste = typeof kopf.getSetCookie === 'function' ? kopf.getSetCookie() : [res.headers.get('set-cookie') || ''];
  return liste.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
}

type Anmeldung = { personId: number; personType: number; klasseId: number | null };

async function anmelden(
  server: string,
  schule: string,
  benutzer: string,
  passwort: string,
): Promise<{ sitzung: Sitzung; klasseName: string | null; klasseId: number | null; personTyp: number }> {
  const url = `${basisUrl(server)}/WebUntis/jsonrpc.do?school=${encodeURIComponent(schule)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'anmelden',
      method: 'authenticate',
      params: { user: benutzer, password: passwort, client: 'education-planner' },
      jsonrpc: '2.0',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const daten = (await res.json()) as { result?: Anmeldung & { sessionId?: string }; error?: Fehler };
  if (daten.error) throw new Error(fehlerText(daten.error));
  const ergebnis = daten.result;
  if (!ergebnis?.personId) throw new Error('WebUntis hat keine Person-ID geliefert.');
  const cookie = cookiesAus(res);
  if (!cookie) throw new Error('WebUntis hat keine Sitzung geliefert.');
  const sitzung: Sitzung = {
    cookie,
    stand: Date.now(),
    server,
    schule,
    personId: ergebnis.personId,
  };
  let klasseName: string | null = null;
  if (ergebnis.klasseId) {
    try {
      const klassen = await rpc<Array<{ id: number; name: string; longName?: string }>>(sitzung, 'getKlassen', {});
      const treffer = klassen.find((k) => k.id === ergebnis.klasseId);
      klasseName = treffer ? treffer.longName || treffer.name : null;
    } catch {
      /* Klassenname ist schmückend, kein Grund zu scheitern */
    }
  }
  return {
    sitzung,
    klasseName,
    klasseId: ergebnis.klasseId ?? null,
    personTyp: ergebnis.personType || 5,
  };
}

async function rpc<T>(sitzung: Sitzung, method: string, params: unknown): Promise<T> {
  const url = `${basisUrl(sitzung.server)}/WebUntis/jsonrpc.do?school=${encodeURIComponent(sitzung.schule)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sitzung.cookie },
    body: JSON.stringify({ id: method, method, params, jsonrpc: '2.0' }),
    signal: AbortSignal.timeout(20_000),
  });
  const daten = (await res.json()) as { result?: T; error?: Fehler };
  if (daten.error) throw new Error(`WebUntis ${method}: ${fehlerText(daten.error)}`);
  return daten.result as T;
}

/** Sitzung aus dem Zwischenspeicher oder frisch anmelden. */
async function sitzungFuer(zugang: Zugang): Promise<Sitzung> {
  const vorhanden = sitzungen.get(zugang.user_id);
  if (vorhanden && vorhanden.server === zugang.server && vorhanden.schule === zugang.schule && Date.now() - vorhanden.stand < SITZUNG_MS) {
    return vorhanden;
  }
  const { sitzung } = await anmelden(zugang.server, zugang.schule, zugang.benutzer, entschluesseln(zugang.passwort));
  sitzungen.set(zugang.user_id, sitzung);
  return sitzung;
}

/**
 * Führt eine Abfrage aus und meldet sich bei „Sitzung abgelaufen“ einmal neu an.
 * WebUntis beendet Sitzungen nach etwa 30 Minuten Untätigkeit.
 */
async function mitSitzung<T>(zugang: Zugang, arbeit: (sitzung: Sitzung) => Promise<T>): Promise<T> {
  try {
    return await arbeit(await sitzungFuer(zugang));
  } catch (fehler) {
    const text = (fehler as Error).message || '';
    if (!/abgelaufen|session|Sitzung/i.test(text)) throw fehler;
    sitzungen.delete(zugang.user_id);
    return arbeit(await sitzungFuer(zugang));
  }
}

async function namen(sitzung: Sitzung, userId: number): Promise<Record<string, Map<number, string>>> {
  const vorhanden = namenCache.get(userId);
  if (vorhanden && Date.now() - vorhanden.stand < NAMEN_MS) return vorhanden.werte;
  const [subjects, teachers, rooms, klassen] = await Promise.all([
    rpc<Array<{ id: number; name: string; longName?: string }>>(sitzung, 'getSubjects', {}).catch(() => []),
    rpc<Array<{ id: number; name: string; longName?: string }>>(sitzung, 'getTeachers', {}).catch(() => []),
    rpc<Array<{ id: number; name: string; longName?: string }>>(sitzung, 'getRooms', {}).catch(() => []),
    rpc<Array<{ id: number; name: string; longName?: string }>>(sitzung, 'getKlassen', {}).catch(() => []),
  ]);
  const bauen = (liste: Array<{ id: number; name: string; longName?: string }>) =>
    new Map(liste.map((e) => [e.id, e.longName || e.name]));
  const werte = {
    subjects: bauen(subjects),
    teachers: bauen(teachers),
    rooms: bauen(rooms),
    klassen: bauen(klassen),
  };
  namenCache.set(userId, { stand: Date.now(), werte });
  return werte;
}

type Lektion = {
  id: number;
  date: number;
  startTime: number;
  endTime: number;
  code?: string;
  subject?: Array<{ id: number }>;
  teachers?: Array<{ id: number }>;
  rooms?: Array<{ id: number }>;
  klassen?: Array<{ id: number }>;
  lstext?: string;
  info?: string;
};

type Pruefung = {
  id: number;
  examType?: string;
  subject?: string | { name?: string };
  examDate: number;
  startTime?: number;
  endTime?: number;
  rooms?: string[];
  teachers?: string[];
  text?: string;
};

/**
 * Stundenplan und Prüfungen eines Nutzers als Kalendereinträge.
 * Ohne hinterlegten Zugang leer — die App läuft dann ohne WebUntis weiter.
 */
export async function stundenplanFuer(userId: number, von: Date, bis: Date): Promise<Eintrag[]> {
  const zugang = await zeile(userId);
  if (!zugang || !zugang.person_id) return [];

  const schluesselPlan = `${userId}|${ymd(von)}-${ymd(bis)}`;
  const treffer = planCache.get(schluesselPlan);
  if (treffer && Date.now() - treffer.stand < CACHE_MS) return treffer.eintraege;

  try {
    const { stunden, pruefungen, liste } = await mitSitzung(zugang, async (sitzung) => {
      const [stunden, pruefungen] = await Promise.all([
        rpc<Lektion[]>(sitzung, 'getTimetable', {
          id: zugang.person_id,
          type: zugang.person_typ || 5,
          startDate: Number(ymd(von)),
          endDate: Number(ymd(bis)),
          options: { element: { id: zugang.person_id, type: zugang.person_typ || 5 } },
        }).catch(() => [] as Lektion[]),
        fetch(
          `${basisUrl(zugang.server)}/WebUntis/api/exams?startDate=${ymd(von)}&endDate=${ymd(bis)}&format=1`,
          { headers: { Cookie: sitzung.cookie }, signal: AbortSignal.timeout(20_000) },
        )
          .then((r) => (r.ok ? r.json() : { data: { exams: [] } }))
          .then((d: { data?: { exams?: Pruefung[] } }) => d.data?.exams ?? [])
          .catch(() => [] as Pruefung[]),
      ]);
      const liste = await namen(sitzung, userId).catch(
        () => ({}) as Record<string, Map<number, string>>,
      );
      return { stunden, pruefungen, liste };
    });

    const gebaut: Eintrag[] = [];
    for (const stunde of stunden) {
      const datum = ymdIso(stunde.date);
      const fach =
        stunde.subject?.map((s) => liste.subjects?.get(s.id) || String(s.id)).join(', ') || 'Unterricht';
      const lehrer = stunde.teachers
        ?.map((t) => liste.teachers?.get(t.id) || '')
        .filter(Boolean)
        .join(', ');
      const raum = stunde.rooms
        ?.map((r) => liste.rooms?.get(r.id) || '')
        .filter(Boolean)
        .join(', ');
      const ausgefallen = stunde.code === 'cancelled';
      gebaut.push({
        id: `wu:${stunde.id}:${datum}:${stunde.startTime}`,
        titel: ausgefallen ? `${fach} — entfällt` : fach,
        art: 'stunde',
        fach,
        ort: raum || null,
        notiz: [lehrer && `Lehrer: ${lehrer}`, stunde.info, stunde.lstext].filter(Boolean).join('\n') || null,
        start: berlinIso(datum, stunde.startTime),
        ende: berlinIso(datum, stunde.endTime),
        ganztaegig: false,
        quelle: 'webuntis',
        code: stunde.code,
      });
    }
    for (const pruefung of pruefungen) {
      const datum = ymdIso(pruefung.examDate);
      const fach =
        typeof pruefung.subject === 'string' ? pruefung.subject : pruefung.subject?.name || 'Prüfung';
      gebaut.push({
        id: `wu-exam:${pruefung.id}`,
        titel: `${pruefung.examType ? `${pruefung.examType}: ` : ''}${fach}`,
        art: 'pruefung',
        fach,
        ort: pruefung.rooms?.join(', ') || null,
        notiz:
          [pruefung.text, pruefung.teachers?.length ? `Lehrer: ${pruefung.teachers.join(', ')}` : '']
            .filter(Boolean)
            .join('\n') || null,
        start: berlinIso(datum, pruefung.startTime || 800),
        ende: pruefung.endTime ? berlinIso(datum, pruefung.endTime) : null,
        ganztaegig: false,
        quelle: 'webuntis',
      });
    }
    gebaut.sort((a, b) => a.start.localeCompare(b.start));
    planCache.set(schluesselPlan, { stand: Date.now(), eintraege: gebaut });
    if (zugang.status !== 'ok' || zugang.letzter_fehler) await statusSetzen(userId, 'ok', null);
    return gebaut;
  } catch (fehler) {
    const text = (fehler as Error).message || 'Unbekannter Fehler';
    console.error('[webuntis]', `Nutzer ${userId}:`, text);
    await statusSetzen(userId, 'fehler', text);
    throw fehler;
  }
}

/** Zwischenspeicher eines Nutzers leeren (nach Anmeldung, Abmeldung, Passwortwechsel). */
function vergessen(userId: number): void {
  sitzungen.delete(userId);
  namenCache.delete(userId);
  for (const schluesselPlan of planCache.keys()) {
    if (schluesselPlan.startsWith(`${userId}|`)) planCache.delete(schluesselPlan);
  }
}

/* ------------------------------------------------------------------ */
/* Routen                                                              */
/* ------------------------------------------------------------------ */

export const untisRouter = sicher(Router());

untisRouter.get('/schulen', requireAuth, async (req, res) => {
  const suche = String(req.query.suche || '');
  if (suche.trim().length < 2) {
    res.json({ schulen: [] });
    return;
  }
  try {
    res.json({ schulen: await schulSuche(suche) });
  } catch (e) {
    fail(res, 502, 'schulsuche', (e as Error).message || 'Schulsuche nicht erreichbar.');
  }
});

untisRouter.get('/', requireAuth, async (req: AuthRequest, res) => {
  const zugang = await zeile(req.userId!);
  if (!zugang) {
    res.json({ verbunden: false });
    return;
  }
  res.json({
    verbunden: Boolean(zugang.person_id),
    server: zugang.server,
    schule: zugang.schule,
    schulname: zugang.schulname,
    benutzer: zugang.benutzer,
    personId: zugang.person_id,
    klasse: zugang.klasse_name,
    status: zugang.status,
    fehler: zugang.letzter_fehler,
    geprueftAt: zugang.geprueft_at,
  });
});

const anmeldeSchema = z.object({
  server: z.string().min(3).max(200),
  schule: z.string().min(1).max(120),
  benutzer: z.string().min(1).max(120),
  passwort: z.string().min(1).max(200),
  schulname: z.string().max(200).nullable().optional(),
});

untisRouter.post('/anmelden', requireAuth, async (req: AuthRequest, res) => {
  const parsed = anmeldeSchema.safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'invalid-input', parsed.error.issues[0].message);
    return;
  }
  const d = parsed.data;
  try {
    const { sitzung, klasseName, klasseId, personTyp } = await anmelden(
      d.server,
      d.schule,
      d.benutzer,
      d.passwort,
    );
    await pool.query(
      `INSERT INTO untis_zugaenge
         (user_id, server, schule, schulname, benutzer, passwort, person_id, person_typ, klasse_id, klasse_name, status, letzter_fehler, geprueft_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ok',null,now(),now())
       ON CONFLICT (user_id) DO UPDATE SET
         server = EXCLUDED.server, schule = EXCLUDED.schule, schulname = EXCLUDED.schulname,
         benutzer = EXCLUDED.benutzer, passwort = EXCLUDED.passwort,
         person_id = EXCLUDED.person_id, person_typ = EXCLUDED.person_typ,
         klasse_id = EXCLUDED.klasse_id, klasse_name = EXCLUDED.klasse_name,
         status = 'ok', letzter_fehler = null, geprueft_at = now(), updated_at = now()`,
      [
        req.userId,
        sitzung.server,
        d.schule,
        d.schulname || null,
        d.benutzer,
        verschluesseln(d.passwort),
        sitzung.personId,
        personTyp,
        klasseId,
        klasseName,
      ],
    );
    vergessen(req.userId!);
    sitzungen.set(req.userId!, sitzung);
    res.json({ verbunden: true, klasse: klasseName, personId: sitzung.personId });
  } catch (e) {
    fail(res, 400, 'login', (e as Error).message || 'Anmeldung fehlgeschlagen.');
  }
});

/** Erneut anmelden und prüfen, ob die Zugangsdaten noch gelten. */
untisRouter.post('/pruefen', requireAuth, async (req: AuthRequest, res) => {
  const zugang = await zeile(req.userId!);
  if (!zugang) {
    fail(res, 404, 'not-configured', 'Kein WebUntis-Zugang hinterlegt.');
    return;
  }
  vergessen(req.userId!);
  try {
    await sitzungFuer(zugang);
    await statusSetzen(req.userId!, 'ok', null);
    res.json({ ok: true });
  } catch (e) {
    const text = (e as Error).message || 'Anmeldung fehlgeschlagen.';
    await statusSetzen(req.userId!, 'fehler', text);
    fail(res, 400, 'login', text);
  }
});

untisRouter.delete('/', requireAuth, async (req: AuthRequest, res) => {
  await pool.query('DELETE FROM untis_zugaenge WHERE user_id = $1', [req.userId]);
  vergessen(req.userId!);
  res.status(204).end();
});

/** Wochenraster für eine eigene Stundenplan-Ansicht. */
untisRouter.get('/woche', requireAuth, async (req: AuthRequest, res) => {
  const start = req.query.von ? new Date(String(req.query.von)) : new Date();
  if (Number.isNaN(start.getTime())) {
    fail(res, 400, 'invalid-input', 'Datum ist ungültig.');
    return;
  }
  const tage = Math.min(Math.max(Number(req.query.tage || 7), 1), 31);
  const bis = new Date(start.getTime() + tage * 864e5);
  try {
    const eintraege = await stundenplanFuer(req.userId!, new Date(start.getTime() - 864e5), bis);
    res.json({ eintraege });
  } catch (e) {
    fail(res, 502, 'webuntis', (e as Error).message || 'Stundenplan nicht erreichbar.');
  }
});

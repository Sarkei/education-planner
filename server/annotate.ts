import { Router, type Response } from 'express';
import fs from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { z } from 'zod';
import { canWrite, nodeAccess, requireAuth, fail, type AuthRequest } from './guards';
import { absolute } from './storage';
import { pool } from './db';
import { sicher } from './async-router';

/**
 * Anmerkungen zu PDF-Dateien (Text, Freihand, Textmarker).
 *
 * Die Anmerkungen liegen **neben** dem Dokument in der Datenbank, nicht darin.
 * Vorher hat der Server sie mit pdf-lib in die Datei geschrieben — danach waren
 * sie Teil des Blattes und ließen sich weder ändern noch wegnehmen. Jetzt ist
 * die Anmerkungsebene ein eigener Stand je Nutzer und Seite: sie bleibt
 * bearbeitbar, das PDF selbst bleibt unangetastet, und eine Fassung mit
 * eingebrannten Anmerkungen gibt es nur auf Wunsch als Download.
 *
 * Koordinaten kommen in PDF-Punkten mit Ursprung **oben links** an (so rechnet
 * der Browser) und werden beim Export auf den PDF-Ursprung unten links
 * umgerechnet.
 */
export const annotateRouter = sicher(Router());

/** Zeilenabstand als Vielfaches der Schriftgröße — muss zur Vorschau im Browser passen. */
const ZEILENHOEHE = 1.3;

const punkt = z.object({ x: z.number(), y: z.number() });

const strichSchema = z.object({
  /** Punkte in PDF-Punkten, Ursprung oben links. */
  punkte: z.array(punkt).min(1),
  farbe: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Strichstärke in PDF-Punkten. */
  staerke: z.number().min(0.2).max(30),
  /** Marker zeichnet halbtransparent und mit eckigen Enden. */
  art: z.enum(['stift', 'marker']).default('stift'),
});

const textSchema = z.object({
  x: z.number(),
  y: z.number(),
  /** Ungebrochener Text; Zeilenumbrüche entstehen erst beim Zeichnen. */
  text: z.string().min(1).max(2000),
  groesse: z.number().min(6).max(72).default(12),
  farbe: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Kastenbreite in PDF-Punkten; ohne Angabe bis zum Blattrand. */
  breite: z.number().min(20).max(4000).optional(),
});

const seiteSchema = z.object({
  /** Seitennummer, 1-basiert. */
  seite: z.number().int().min(1),
  striche: z.array(strichSchema).default([]),
  texte: z.array(textSchema).default([]),
});

/** Form einer Sicherung — auch die Sync-Dateien schicken denselben Aufbau. */
export const anmerkungenSchema = z.object({
  seiten: z.array(seiteSchema).min(0).max(500),
  /**
   * Stand, den der Browser zuletzt vom Server gesehen hat. Fehlt er, gilt der
   * Aufruf als „schreib, was ich habe" (Altverhalten, z. B. beim Verlassen der
   * Seite per keepalive). Mit Stand erkennt der Server, dass inzwischen jemand
   * anderes gesichert hat, und lehnt ab, statt dessen Seiten zu löschen.
   */
  stand: z
    .string()
    .datetime({ offset: true })
    .or(z.string().datetime())
    .nullish(),
});

export type SeiteDaten = { striche: z.infer<typeof strichSchema>[]; texte: z.infer<typeof textSchema>[] };

/** Sechstelliger Hex-Wert (#rrggbb) zu pdf-lib-Farbe. */
function farbe(hex: string) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return rgb(r, g, b);
}

/**
 * Text auf die Kastenbreite umbrechen.
 *
 * Gespeichert wird der Text ungebrochen; die Zeilen entstehen beim Zeichnen.
 * Nur so ändert sich beim Ziehen an der Kastenbreite auch der Umbruch — vorher
 * standen die Umbrüche fest im Text und blieben beim Verbreitern stehen.
 */
function umbruch(
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  text: string,
  groesse: number,
  maxBreite: number,
): string[] {
  const zeilen: string[] = [];
  for (const absatz of text.split('\n')) {
    if (!absatz.trim()) {
      zeilen.push('');
      continue;
    }
    let aktuell = '';
    for (const wort of absatz.trim().split(/\s+/)) {
      const versuch = aktuell ? `${aktuell} ${wort}` : wort;
      if (!aktuell || font.widthOfTextAtSize(versuch, groesse) <= maxBreite) aktuell = versuch;
      else {
        zeilen.push(aktuell);
        aktuell = wort;
      }
    }
    zeilen.push(aktuell);
  }
  return zeilen;
}

/**
 * Eine Zeile, die auch als einzelnes Wort zu breit ist, mit „…" kürzen —
 * besser als still über den Rand zu schreiben, wo es beim Drucken verschwindet.
 */
function kuerze(font: { widthOfTextAtSize: (t: string, s: number) => number }, text: string, groesse: number, maxBreite: number): string {
  if (font.widthOfTextAtSize(text, groesse) <= maxBreite) return text;
  let kurz = text;
  while (kurz.length > 1 && font.widthOfTextAtSize(`${kurz}…`, groesse) > maxBreite) {
    kurz = kurz.slice(0, -1);
  }
  return `${kurz}…`;
}

/**
 * Zugriff auf ein PDF prüfen. Antwortet bei einem Fehler selbst und gibt dann
 * `null` zurück, damit die Route nur noch aussteigen muss.
 */
async function pdfKnoten(req: AuthRequest, res: Response) {
  const access = await nodeAccess(req.params.id, req.userId!);
  if (!access || access.node.kind !== 'file') {
    fail(res, 404, 'not-found', 'Nicht gefunden.');
    return null;
  }
  if (!/\.pdf$/i.test(access.node.name)) {
    fail(res, 400, 'kein-pdf', 'Anmerkungen gibt es nur für PDF-Dateien.');
    return null;
  }
  return access;
}

/** Anmerkungen eines Dokuments laden — je Seite ein Eintrag. */
annotateRouter.get('/:id/annotate', requireAuth, async (req: AuthRequest, res) => {  const access = await pdfKnoten(req, res);
  if (!access) return;
  const { rows } = await pool.query<{ seite: number; daten: SeiteDaten; updated_at: Date }>(
    'SELECT seite, daten, updated_at FROM pdf_anmerkungen WHERE node_id = $1 ORDER BY seite',
    [access.node.id],
  );
  const seiten: Record<string, SeiteDaten> = {};
  let gespeichert: string | null = null;
  for (const zeile of rows) {
    seiten[String(zeile.seite)] = zeile.daten;
    const zeit = zeile.updated_at.toISOString();
    if (!gespeichert || zeit > gespeichert) gespeichert = zeit;
  }
  res.json({ seiten, gespeichert });
});

/**
 * Kurzer Stand der Anmerkungsebene — für die Zusammenarbeit mehrerer Nutzer.
 *
 * Der Betrachter fragt diesen Endpunkt alle paar Sekunden ab: ein paar Zahlen
 * statt der ganzen Zeichenebene. Erst wenn `stand` sich ändert, wird der
 * vollständige Stand geholt und seitenweise zusammengeführt. Vorher gab es
 * keinen Weg zu sehen, dass ein zweiter Nutzer mitzeichnet.
 */
annotateRouter.get('/:id/annotate/stand', requireAuth, async (req: AuthRequest, res) => {
  const access = await pdfKnoten(req, res);
  if (!access) return;
  const { rows } = await pool.query<{ seite: number; updated_at: Date; von: string | null }>(
    `SELECT a.seite, a.updated_at, u.name AS von
       FROM pdf_anmerkungen a
       LEFT JOIN users u ON u.id = a.updated_by
      WHERE a.node_id = $1
      ORDER BY a.updated_at DESC`,
    [access.node.id],
  );
  const seiten: Record<string, string> = {};
  let stand: string | null = null;
  let von: string | null = null;
  for (const zeile of rows) {
    const zeit = zeile.updated_at.toISOString();
    seiten[String(zeile.seite)] = zeit;
    if (!stand || zeit > stand) {
      stand = zeit;
      von = zeile.von;
    }
  }
  res.json({ stand, seiten, von });
});

/**
 * Anmerkungen sichern: der übergebene Stand ersetzt den alten vollständig.
 *
 * Der Browser schickt nach jeder Änderung (kurz entprellt) den ganzen Stand.
 * Seiten, die nicht mehr dabei sind, werden entfernt — so wirkt auch
 * „Seite leeren" sofort, ohne eigene Löschwege.
 */
annotateRouter.put('/:id/annotate', requireAuth, async (req: AuthRequest, res) => {
  const access = await pdfKnoten(req, res);
  if (!access) return;
  if (!canWrite(access)) {
    fail(res, 403, 'forbidden', 'Keine Schreibrechte.');
    return;
  }
  const eingabe = anmerkungenSchema.safeParse(req.body ?? {});
  if (!eingabe.success) {
    fail(res, 400, 'invalid-input', eingabe.error.issues[0].message);
    return;
  }
  const nodeId = access.node.id;
  const seiten = eingabe.data.seiten.filter((s) => s.striche.length || s.texte.length);
  const nummern = seiten.map((s) => s.seite);

  /*
   * Hat ein anderer Nutzer seit dem zuletzt gesehenen Stand gesichert, wird
   * nichts geschrieben: den Stand zu ersetzen würde dessen Seiten löschen
   * (der Aufruf ersetzt den ganzen Stand). Der Browser bekommt den aktuellen
   * Stand zurück, führt ihn seitenweise mit den eigenen Änderungen zusammen und
   * schickt erneut — so bleibt von beiden Seiten alles erhalten.
   */
  if (eingabe.data.stand) {
    const { rows } = await pool.query<{ neu: Date | null }>(
      'SELECT max(updated_at) AS neu FROM pdf_anmerkungen WHERE node_id = $1',
      [nodeId],
    );
    const fremd = rows[0]?.neu ? new Date(rows[0].neu).getTime() : 0;
    if (fremd > new Date(eingabe.data.stand).getTime() + 2) {
      const aktuell = await pool.query<{ seite: number; daten: SeiteDaten; updated_at: Date }>(
        'SELECT seite, daten, updated_at FROM pdf_anmerkungen WHERE node_id = $1 ORDER BY seite',
        [nodeId],
      );
      const fremdeSeiten: Record<string, SeiteDaten> = {};
      let stand: string | null = null;
      for (const zeile of aktuell.rows) {
        fremdeSeiten[String(zeile.seite)] = zeile.daten;
        const zeit = zeile.updated_at.toISOString();
        if (!stand || zeit > stand) stand = zeit;
      }
      res.status(409).json({
        fehler: 'konflikt',
        message: 'Jemand anderes hat inzwischen mitgezeichnet — der Stand wird zusammengeführt.',
        seiten: fremdeSeiten,
        stand,
      });
      return;
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM pdf_anmerkungen WHERE node_id = $1 AND seite <> ALL($2::int[])', [nodeId, nummern]);
    for (const s of seiten) {
      await client.query(
        `INSERT INTO pdf_anmerkungen (node_id, seite, daten, updated_by)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (node_id, seite)
         DO UPDATE SET daten = EXCLUDED.daten, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [nodeId, s.seite, JSON.stringify({ striche: s.striche, texte: s.texte }), req.userId],
      );
    }
    // Für „zuletzt geändert" in Listen und Suche — die Fassung der Datei bleibt.
    await client.query('UPDATE nodes SET updated_at = now() WHERE id = $1', [nodeId]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  /*
   * Den Stand aus der Datenbank zurückgeben, nicht die Uhr des Servers: der
   * Browser vergleicht ihn beim nächsten Sichern mit dem Datenbankstand, und
   * beide müssen dieselbe Quelle haben.
   */
  const nachher = await pool.query<{ stand: Date | null }>(
    'SELECT max(updated_at) AS stand FROM pdf_anmerkungen WHERE node_id = $1',
    [nodeId],
  );
  res.json({
    ok: true,
    anmerkungen: seiten.length,
    gespeichert: nachher.rows[0]?.stand ? new Date(nachher.rows[0].stand).toISOString() : null,
  });
});

/**
 * Anmerkungen in eine Kopie des PDFs brennen (nicht in die Datei selbst).
 *
 * Gemeinsam genutzt von der Ablage und dem Sync-Ordner: beide haben denselben
 * Aufbau der Zeichenebene, nur der Ort der Anmerkungen unterscheidet sich.
 */
export async function brenneEin(
  roh: Buffer,
  rows: Array<{ seite: number; daten: SeiteDaten }>,
): Promise<Buffer> {
  const doc = await PDFDocument.load(roh, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const seiten = doc.getPages();

  for (const auftrag of rows) {
    const blatt = seiten[auftrag.seite - 1];
    if (!blatt) continue;
    const { width, height } = blatt.getSize();
    const daten = auftrag.daten;

    for (const strich of daten.striche ?? []) {
      for (let i = 1; i < strich.punkte.length; i++) {
        const von = strich.punkte[i - 1];
        const bis = strich.punkte[i];
        /*
         * Browser rechnet von oben, PDF von unten: y umdrehen. Ein einzelner
         * Punkt (Tipp ohne Bewegung) wird als Kreis gezeichnet, sonst
         * verschwindet er spurlos.
         */
        blatt.drawLine({
          start: {
            x: Math.min(Math.max(von.x, 0), width),
            y: Math.min(Math.max(height - von.y, 0), height),
          },
          end: {
            x: Math.min(Math.max(bis.x, 0), width),
            y: Math.min(Math.max(height - bis.y, 0), height),
          },
          thickness: strich.staerke,
          color: farbe(strich.farbe),
          opacity: strich.art === 'marker' ? 0.35 : 1,
          lineCap: strich.art === 'marker' ? 0 : 1,
        });
      }
      if (strich.punkte.length === 1) {
        const p = strich.punkte[0];
        blatt.drawCircle({
          x: Math.min(Math.max(p.x, 0), width),
          y: Math.min(Math.max(height - p.y, 0), height),
          size: strich.staerke / 2,
          color: farbe(strich.farbe),
          opacity: strich.art === 'marker' ? 0.35 : 1,
        });
      }
    }

    for (const t of daten.texte ?? []) {
      const links = Math.min(Math.max(t.x, 0), width);
      const platz = Math.max(20, Math.min(t.breite ?? width - links - 4, width - links - 4));
      for (const [i, zeile] of umbruch(font, t.text, t.groesse, platz).entries()) {
        if (!zeile.trim()) continue;
        const oben = t.y + i * t.groesse * ZEILENHOEHE;
        blatt.drawText(kuerze(font, zeile, t.groesse, platz), {
          x: links,
          // drawText setzt die Grundlinie — die Eingabe meint die Oberkante.
          y: Math.min(Math.max(height - oben - t.groesse * 0.9, 0), height),
          size: t.groesse,
          font,
          color: farbe(t.farbe),
        });
      }
    }
  }

  return Buffer.from(await doc.save());
}

/**
 * Fassung mit eingebrannten Anmerkungen zum Herunterladen.
 *
 * Die Datei im Speicher bleibt unberührt; gezeichnet wird in eine Kopie im
 * Arbeitsspeicher. Wer das beschriftete Blatt braucht (Drucken, weitergeben),
 * holt es hier.
 */
annotateRouter.get('/:id/annotate/pdf', requireAuth, async (req: AuthRequest, res) => {
  const access = await pdfKnoten(req, res);
  if (!access) return;
  const node = access.node;
  const pfad = absolute(node.storage_path);
  if (!fs.existsSync(pfad)) {
    fail(res, 404, 'missing', 'Datei fehlt im Speicher.');
    return;
  }
  const { rows } = await pool.query<{ seite: number; daten: SeiteDaten }>(
    'SELECT seite, daten FROM pdf_anmerkungen WHERE node_id = $1 ORDER BY seite',
    [node.id],
  );
  const name = `${node.name.replace(/\.pdf$/i, '')} (beschriftet).pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  if (!rows.length) {
    // Nichts zu zeichnen — dann ist die Originaldatei genau das Richtige.
    res.send(fs.readFileSync(pfad));
    return;
  }

  try {
    res.send(await brenneEin(fs.readFileSync(pfad), rows));
  } catch (e) {
    fail(res, 500, 'fehler', e instanceof Error ? e.message : 'PDF konnte nicht erzeugt werden.');
  }
});

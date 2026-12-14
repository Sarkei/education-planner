import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { z } from 'zod';
import { canWrite, nodeAccess, requireAuth, fail, type AuthRequest } from './guards';
import { absolute, saveVersion, writeAtomic } from './storage';
import { pool } from './db';
import { indexNode } from './indexer';
import { sicher } from './async-router';

/**
 * Anmerkungen in ein PDF schreiben (Text, Freihand, Textmarker).
 *
 * Der Browser kann ein PDF nicht speichern — er zeigt es nur an. Die
 * Bearbeitungswerkzeuge sammeln ihre Striche und Texte deshalb im Browser und
 * schicken sie hierher; pdf-lib schreibt sie in eine Kopie und die ersetzt das
 * Original. Vorher wird eine Version gesichert, damit die alte Fassung bleibt.
 *
 * Koordinaten kommen in PDF-Punkten mit Ursprung **oben links** an (so rechnet
 * der Browser) und werden hier auf den PDF-Ursprung unten links umgerechnet.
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
  text: z.string().min(1).max(2000),
  groesse: z.number().min(6).max(72).default(12),
  farbe: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const seiteSchema = z.object({
  /** Seitennummer, 1-basiert. */
  seite: z.number().int().min(1),
  striche: z.array(strichSchema).default([]),
  texte: z.array(textSchema).default([]),
});

const schema = z.object({
  seiten: z.array(seiteSchema).min(1).max(500),
});

/** Sechstelliger Hex-Wert (#rrggbb) zu pdf-lib-Farbe. */
function farbe(hex: string) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return rgb(r, g, b);
}

/**
 * Text auf eine Zeile bringen, die ins Blatt passt.
 *
 * pdf-lib bricht nicht selbst um und kennt die Breite jedes Zeichens erst über
 * die eingebettete Schrift. Was nicht passt, wird mit „…" gekürzt — besser als
 * still über den Rand zu schreiben, wo es beim Drucken verschwindet.
 */
function kuerze(font: { widthOfTextAtSize: (t: string, s: number) => number }, text: string, groesse: number, maxBreite: number): string {
  if (font.widthOfTextAtSize(text, groesse) <= maxBreite) return text;
  let kurz = text;
  while (kurz.length > 1 && font.widthOfTextAtSize(`${kurz}…`, groesse) > maxBreite) {
    kurz = kurz.slice(0, -1);
  }
  return `${kurz}…`;
}

annotateRouter.post('/:id/annotate', requireAuth, async (req: AuthRequest, res) => {
  const geprueft = schema.safeParse(req.body ?? {});
  if (!geprueft.success) {
    fail(res, 400, 'invalid-input', geprueft.error.issues[0].message);
    return;
  }
  const access = await nodeAccess(req.params.id, req.userId!);
  if (!access || access.node.kind !== 'file') {
    fail(res, 404, 'not-found', 'Nicht gefunden.');
    return;
  }
  if (!canWrite(access)) {
    fail(res, 403, 'forbidden', 'Keine Schreibrechte.');
    return;
  }
  const node = access.node;
  if (!/\.pdf$/i.test(node.name)) {
    fail(res, 400, 'kein-pdf', 'Anmerkungen gibt es nur für PDF-Dateien.');
    return;
  }

  const pfad = absolute(node.storage_path);
  if (!fs.existsSync(pfad)) {
    fail(res, 404, 'missing', 'Datei fehlt im Speicher.');
    return;
  }

  try {
    const doc = await PDFDocument.load(fs.readFileSync(pfad), { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const seiten = doc.getPages();

    let geschrieben = 0;
    for (const auftrag of geprueft.data.seiten) {
      const blatt = seiten[auftrag.seite - 1];
      // Seite gibt es nicht (mehr) — still überspringen wäre falsch, also melden.
      if (!blatt) {
        fail(res, 400, 'seite-fehlt', `Seite ${auftrag.seite} gibt es in diesem PDF nicht.`);
        return;
      }
      const { width, height } = blatt.getSize();

      for (const strich of auftrag.striche) {
        const quelle = farbe(strich.farbe);
        // Marker soll durchscheinen, Stift deckend.
        const farbeMitAlpha = strich.art === 'marker' ? farbe(strich.farbe) : quelle;
        for (let i = 1; i < strich.punkte.length; i++) {
          const von = strich.punkte[i - 1];
          const bis = strich.punkte[i];
          /*
           * Browser rechnet von oben, PDF von unten: y umdrehen. Ein einzelner
           * Punkt (Tipp ohne Bewegung) wird als kurzer Strich gezeichnet, sonst
           * verschwindet er spurlos.
           */
          const x1 = Math.min(Math.max(von.x, 0), width);
          const x2 = Math.min(Math.max(bis.x, 0), width);
          const y1 = Math.min(Math.max(height - von.y, 0), height);
          const y2 = Math.min(Math.max(height - bis.y, 0), height);
          blatt.drawLine({
            start: { x: x1, y: y1 },
            end: { x: x2, y: y2 },
            thickness: strich.staerke,
            color: farbeMitAlpha,
            opacity: strich.art === 'marker' ? 0.35 : 1,
            lineCap: strich.art === 'marker' ? 0 : 1,
          });
          geschrieben++;
        }
        if (strich.punkte.length === 1) {
          const p = strich.punkte[0];
          blatt.drawCircle({
            x: Math.min(Math.max(p.x, 0), width),
            y: Math.min(Math.max(height - p.y, 0), height),
            size: strich.staerke / 2,
            color: farbeMitAlpha,
            opacity: strich.art === 'marker' ? 0.35 : 1,
          });
          geschrieben++;
        }
      }

      for (const t of auftrag.texte) {
        const links = Math.min(Math.max(t.x, 0), width);
        /*
         * Mehrzeilig: der Browser bricht den Text vor dem Senden um, hier wird
         * Zeile für Zeile gesetzt. `ZEILENHOEHE` ist derselbe Faktor wie in der
         * Vorschau (1,3 der Schriftgröße), damit Umbrüche zusammenfallen.
         */
        t.text.split('\n').forEach((zeile, i) => {
          if (!zeile.trim()) return;
          const passt = kuerze(font, zeile, t.groesse, Math.max(20, width - links - 4));
          const oben = t.y + i * t.groesse * ZEILENHOEHE;
          blatt.drawText(passt, {
            x: links,
            // drawText setzt die Grundlinie — die Eingabe meint die Oberkante.
            y: Math.min(Math.max(height - oben - t.groesse * 0.9, 0), height),
            size: t.groesse,
            font,
            color: farbe(t.farbe),
          });
          geschrieben++;
        });
      }
    }

    if (!geschrieben) {
      fail(res, 400, 'leer', 'Es waren keine Anmerkungen dabei.');
      return;
    }

    // Alte Fassung sichern, dann atomar ersetzen.
    await saveVersion(node.id, pfad, Number(node.version), req.userId!, pool);
    const bytes = await doc.save();
    const groesse = await writeAtomic(pfad, Buffer.from(bytes));
    await pool.query('UPDATE nodes SET size = $2, version = version + 1, updated_at = now() WHERE id = $1', [
      node.id,
      groesse,
    ]);
    void indexNode(node.id).catch(() => undefined);

    res.json({ ok: true, size: groesse, anmerkungen: geschrieben, version: Number(node.version) + 1 });
  } catch (e) {
    fail(res, 500, 'fehler', e instanceof Error ? e.message : 'Anmerkungen konnten nicht geschrieben werden.');
  }
});

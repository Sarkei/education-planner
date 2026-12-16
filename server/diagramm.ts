import { Router } from 'express';
import { requireAuth } from './guards';
import { sicher } from './async-router';

/**
 * Adresse des Diagramm-Editors (draw.io / diagrams.net).
 *
 * Der Editor läuft als eigene Seite in einem Rahmen und tauscht den Zeichnungs-
 * inhalt per Nachricht mit der App aus. Voreinstellung ist der öffentliche
 * Editor von diagrams.net; für den Betrieb ohne Fremddienst genügt
 * `DRAWIO_URL=http://drawio` mit dem eigenen `jgraph/drawio`-Container.
 *
 * Ausgeliefert wird die Adresse hier statt fest im Frontend, damit sie ohne
 * neuen Bau umgestellt werden kann.
 */
export const diagrammRouter = sicher(Router());

const STANDARD = 'https://embed.diagrams.net';

diagrammRouter.get('/', requireAuth, (_req, res) => {
  const roh = (process.env.DRAWIO_URL || STANDARD).trim().replace(/\/+$/, '');
  let url = STANDARD;
  try {
    // Nur http(s) zulassen — sonst landet eine falsche Einstellung im Rahmen.
    const geprueft = new URL(roh);
    if (geprueft.protocol === 'http:' || geprueft.protocol === 'https:') url = geprueft.toString().replace(/\/+$/, '');
  } catch {
    /* unbrauchbare Angabe: Voreinstellung nehmen */
  }
  res.json({ url });
});

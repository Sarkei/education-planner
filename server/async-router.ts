import type { NextFunction, Request, Response, Router } from 'express';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

/**
 * Express 4 kennt keine abgefangenen Promises: wirft ein async-Handler, bleibt
 * die Anfrage ohne Antwort stehen — im Browser ein Ladebalken, hinter
 * Cloudflare ein 524 nach zwei Minuten. Dieses Wrapper-Muster fängt den Fehler
 * und antwortet mit 500, damit der Fehler sichtbar wird statt zu hängen.
 */
export function sicher<T extends Router>(router: T): T {
  const methoden = ['get', 'post', 'patch', 'put', 'delete'] as const;
  for (const methode of methoden) {
    const original = router[methode].bind(router) as (...args: unknown[]) => unknown;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (router as any)[methode] = (pfad: unknown, ...handler: Handler[]) =>
      original(
        pfad,
        ...handler.map((h) => (req: Request, res: Response, next: NextFunction) =>
          Promise.resolve(h(req, res, next)).catch((fehler: unknown) => {
            console.error(`[${req.method} ${req.originalUrl}]`, (fehler as Error)?.message ?? fehler);
            if (!res.headersSent) {
              res.status(500).json({ error: 'server', message: 'Unerwarteter Fehler auf dem Server.' });
            }
          }),
        ),
      );
  }
  return router;
}

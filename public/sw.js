/**
 * Gemeinsamer Service Worker — dieselbe Fassung in allen Apps.
 *
 * Zwei Aufgaben:
 *   1. **Push** — Nachrichten anzeigen, auch wenn die App geschlossen ist.
 *   2. **Offline** — die App-Shell (HTML, JS, CSS, Icons) vorhalten, damit die
 *      App ohne Netz startet und eine ehrliche Meldung zeigt statt der
 *      Browser-Fehlerseite.
 *
 * **Was NICHT gecacht wird:** alles unter `/api/`. Daten müssen aktuell sein;
 * ein zwischengespeicherter Kontostand oder Spielstand wäre schlimmer als eine
 * Fehlermeldung. Bei fehlendem Netz antwortet der Worker dort mit 503 und einem
 * JSON-Fehler, den die Apps erkennen können.
 *
 * **Warum die gehashten Dateinamen unproblematisch sind:** Vite hängt einen
 * Hash an jeden Dateinamen. Ein neuer Build erzeugt neue Namen, der alte Cache
 * wird beim Aktivieren gelöscht. Es kann also nie ein veralteter Code laufen.
 *
 * Beim Ändern dieser Datei `CACHE_VERSION` erhöhen — sonst behalten bestehende
 * Installationen den alten Stand.
 */

const CACHE_VERSION = 'shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest'];

/* ---------------- Installation ---------------- */

self.addEventListener('install', (event) => {
  // Sofort aktiv werden, nicht auf den nächsten Start warten.
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      // Einzeln, damit eine fehlende Datei die Installation nicht kippt.
      await Promise.all(
        SHELL.map((pfad) =>
          cache.add(new Request(pfad, { cache: 'reload' })).catch(() => undefined),
        ),
      );
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const namen = await caches.keys();
      await Promise.all(
        namen.filter((n) => n !== CACHE_VERSION).map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

/* ---------------- Abrufe: Offline-Fähigkeit ---------------- */

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Nur GET. Alles andere (POST/PUT/DELETE) geht immer ans Netz.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Andere Hosts nicht anfassen (Karten, APIs von Dritten).
  if (url.origin !== self.location.origin) return;

  // Daten niemals cachen.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({ ok: false, fehler: 'offline', meldung: 'Keine Verbindung.' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    );
    return;
  }

  // Navigationen: erst Netz, sonst die Startseite aus dem Cache.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          const cache = await caches.open(CACHE_VERSION);
          return (
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            new Response(
              '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
                '<body style="font:16px system-ui;padding:2rem;text-align:center">' +
                '<h1>Keine Verbindung</h1><p>Die App braucht beim ersten Start Netz.</p>' +
                '</body>',
              { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
            )
          );
        }
      })(),
    );
    return;
  }

  // Statische Dateien: erst Cache (schnell), parallel im Hintergrund auffrischen.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const treffer = await cache.match(request);
      const netz = fetch(request)
        .then((antwort) => {
          if (antwort.ok && antwort.type === 'basic') {
            cache.put(request, antwort.clone()).catch(() => undefined);
          }
          return antwort;
        })
        .catch(() => undefined);
      return treffer || (await netz) || Response.error();
    })(),
  );
});

/* ---------------- Push ---------------- */

self.addEventListener('push', (event) => {
  let daten = { title: 'Benachrichtigung', body: '', url: '/', icon: '/icon-192.png', badge: '/badge-96.png' };
  try {
    if (event.data) daten = { ...daten, ...event.data.json() };
  } catch {
    // Kein JSON — dann den reinen Text nehmen.
    if (event.data) daten.body = event.data.text();
  }

  /*
   * `badge` MUSS eine einfarbige Silhouette als PNG mit Transparenz sein.
   * Ohne gültiges Badge fällt Android auf das App-Icon zurück und schrumpft es
   * zu einem weißen Quadrat — bei mehreren Apps sieht man dann nur Kästen und
   * kann nicht zuordnen, welche App die Nachricht geschickt hat.
   */
  event.waitUntil(
    self.registration.showNotification(daten.title, {
      body: daten.body,
      icon: daten.icon,
      badge: daten.badge,
      // Ein Tag pro Nachrichtentyp: gleiche Nachrichten ersetzen sich,
      // statt sich zu stapeln.
      tag: daten.tag || 'allgemein',
      data: { url: daten.url || '/' },
      vibrate: [90, 40, 90],
    }),
  );
});

/* ---------------- Klick auf die Benachrichtigung ---------------- */

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const ziel = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((fenster) => {
      // Schon offen? Dann dorthin springen.
      for (const f of fenster) {
        if ('focus' in f) {
          f.navigate(ziel);
          return f.focus();
        }
      }
      // Sonst neu öffnen.
      if (self.clients.openWindow) return self.clients.openWindow(ziel);
      return undefined;
    }),
  );
});

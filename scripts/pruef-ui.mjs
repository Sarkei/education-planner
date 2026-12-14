/**
 * Prüft die Oberfläche des Education Planners wie ein Mensch mit drei Bildschirmen.
 *
 *   docker run --rm --network host -v "$PWD:/app" -v shots_node_modules:/nm \
 *     -e NODE_PATH=/nm/node_modules -w /app \
 *     mcr.microsoft.com/playwright:v1.60.0-jammy node scripts/pruef-ui.mjs
 *
 * Gemessen wird, was man sonst nur sieht, wenn Tim es meldet:
 * Querscrollen, Sichtbarkeit der Navigation je Gerät, Trefferflächen unter
 * 44 px, Textkontrast unter 4,5:1 und JavaScript-Fehler.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

// Playwright liegt im Volume shots_node_modules, nicht im Projekt — ESM findet es
// nur über einen require, der dort ansetzt.
const laden = createRequire(process.env.PW_PFAD || '/nm/node_modules/index.cjs');
const { chromium, devices } = laden('playwright');

const BASIS = process.env.BASIS || 'https://education-planner.nas-timgreen.com';
const AUS = process.env.AUS || '.shots';
const ROUTEN = [
  ['files', '/#/files'],
  ['kalender', '/#/kalender'],
  ['noten', '/#/noten'],
  ['berichtsheft', '/#/berichtsheft'],
  ['chat', '/#/chat'],
  ['ablage', '/#/ablage'],
  ['search', '/#/search'],
  ['trash', '/#/trash'],
  ['einstellungen', '/#/einstellungen'],
  ['benachrichtigungen', '/#/benachrichtigungen'],
];
const BREITEN = [
  { name: '360', breite: 360, hoehe: 800, mobil: true },
  { name: '390', breite: 390, hoehe: 844, mobil: true },
  { name: '768', breite: 768, hoehe: 1024, mobil: true },
  { name: '1440', breite: 1440, hoehe: 900, mobil: false },
];
const THEMEN = ['light', 'dark'];

const masse = `
(() => {
  const ergebnis = {
    querscrollen: document.documentElement.scrollWidth > window.innerWidth + 1,
    scrollBreite: document.documentElement.scrollWidth,
    fensterBreite: window.innerWidth,
    sidebar: null,
    tabbar: null,
    kleineZiele: [],
    kleineZieleMaus: [],
    kontrastFehler: [],
    ueberlappung: [],
  };
  const sidebar = document.querySelector('.sidebar');
  if (sidebar) {
    const st = getComputedStyle(sidebar);
    ergebnis.sidebar = st.display === 'none' ? 'aus' : 'an';
  }
  const tabbar = document.querySelector('.tabbar');
  if (tabbar) {
    const st = getComputedStyle(tabbar);
    const r = tabbar.getBoundingClientRect();
    ergebnis.tabbar = st.display === 'none' ? 'aus' : 'an:' + Math.round(r.height) + 'px@' + Math.round(r.top);
  }

  const sichtbar = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
  };

  // Trefferflächen: alles, was klickbar ist und Text oder Icon trägt.
  // 44 px gilt für Touch; am Mauszeiger ist der Baum seit 3.0.2 bewusst dicht
  // (Zeile 24 px), dort zählt nur, dass nichts unter 24 px bleibt.
  const grob = window.matchMedia('(pointer: coarse)').matches;
  for (const el of document.querySelectorAll('button, a[href], [role="button"]')) {
    if (!sichtbar(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 44 - 1 || r.width < 24) {
      const text = (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 28);
      if (text) {
        const ziel = grob ? ergebnis.kleineZiele : ergebnis.kleineZieleMaus;
        ziel.push(text + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
    }
  }

  // Kontrast von reinem Text (keine Icons)
  const lum = (c) => {
    const [r, g, b] = c;
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const parse = (s) => {
    const m = s.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const teile = m[1].split(',').map((x) => parseFloat(x));
    if (teile.length > 3 && teile[3] === 0) return null;
    return teile.slice(0, 3);
  };
  const grund = (el) => {
    let n = el;
    while (n && n !== document.documentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c) return c;
      n = n.parentElement;
    }
    return parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255];
  };
  for (const el of document.querySelectorAll('p, span, li, h1, h2, h3, button, label, td, th')) {
    if (!sichtbar(el) || el.children.length > 0) continue;
    const text = (el.textContent || '').trim();
    if (text.length < 3) continue;
    const st = getComputedStyle(el);
    const fg = parse(st.color);
    if (!fg) continue;
    const bg = grund(el);
    const l1 = lum(fg), l2 = lum(bg);
    const verhaeltnis = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const gross = parseFloat(st.fontSize) >= 24 || (parseFloat(st.fontSize) >= 18.66 && Number(st.fontWeight) >= 700);
    const grenze = gross ? 3 : 4.5;
    if (verhaeltnis < grenze) {
      ergebnis.kontrastFehler.push({
        text: text.slice(0, 30),
        verhaeltnis: Math.round(verhaeltnis * 100) / 100,
        grenze,
        farbe: st.color,
      });
    }
  }
  // doppelte Kontraste zusammenfassen
  const gesehen = new Set();
  ergebnis.kontrastFehler = ergebnis.kontrastFehler.filter((k) => {
    const s = k.text + k.verhaeltnis;
    if (gesehen.has(s)) return false;
    gesehen.add(s);
    return true;
  }).slice(0, 8);

  return ergebnis;
})()
`;

async function anmelden(request) {
  const r = await request.get(`${BASIS}/api/auth/demo`);
  if (!r.ok()) throw new Error(`Demo-Anmeldung fehlgeschlagen: ${r.status()}`);
  const d = await r.json();
  return d.token;
}

const browser = await chromium.launch();
const request = await browser.newContext().then((c) => c.request);
const token = await anmelden(request);

const bericht = [];
fs.mkdirSync(AUS, { recursive: true });

for (const breite of BREITEN) {
  for (const thema of THEMEN) {
    const ctx = await browser.newContext({
      viewport: { width: breite.breite, height: breite.hoehe },
      deviceScaleFactor: 1,
      isMobile: breite.mobil,
      hasTouch: breite.mobil,
      colorScheme: thema,
      locale: 'de-DE',
      userAgent: breite.mobil ? devices['Pixel 7'].userAgent : undefined,
    });
    await ctx.addInitScript(
      ([t, th]) => {
        localStorage.setItem('eduplanner.token', t);
        localStorage.setItem('eduplanner.theme', th);
      },
      [token, thema],
    );
    const page = await ctx.newPage();
    const fehler = [];
    page.on('pageerror', (e) => fehler.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') fehler.push('console: ' + m.text().slice(0, 120));
    });
    page.on('response', (r) => {
      if (r.status() >= 400 && !r.url().includes('/api/auth/')) fehler.push(`HTTP ${r.status()} ${r.url().slice(-60)}`);
    });

    for (const [name, pfad] of ROUTEN) {
      await page.goto(BASIS + pfad, { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(700);
      const m = await page.evaluate(masse);
      bericht.push({ breite: breite.name, thema, seite: name, ...m, fehler: [...new Set(fehler)] });
      if (['files', 'kalender', 'noten'].includes(name) || (breite.name === '390' && name === 'einstellungen')) {
        await page.screenshot({ path: `${AUS}/${name}-${breite.name}-${thema}.png` });
      }
    }
    await ctx.close();
  }
}

await browser.close();
console.log(JSON.stringify(bericht, null, 1));

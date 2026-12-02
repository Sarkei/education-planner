import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * pdf.js braucht neben dem Code auch Daten: Standardschriften, CMap-Tabellen
 * (für Sonderzeichen und asiatische Schriften), ICC-Profile und die
 * WebAssembly-Module für JPEG2000-, JBIG2- und Farbmanagement-Dekodierung.
 *
 * Diese Dateien liegen in `node_modules/pdfjs-dist/` und landen beim normalen
 * Bauen NICHT im `dist`-Ordner. Fehlen sie, bricht das Zeichnen bei PDFs ab,
 * die eingescannte Bilder oder eingebettete Schriften mitbringen — im
 * schlimmsten Fall bleibt die Fläche leer oder schwarz, weil die Ausnahme den
 * gesamten Zeichenvorgang beendet.
 *
 * Dieses Plugin kopiert die Ordner nach `dist/pdfjs/<art>/`; die Pfade setzt
 * `src/components/PdfViewer.tsx`.
 */
function pdfJsDaten(): Plugin {
  const quellen: Array<[string, string]> = [
    ['standard_fonts', 'pdfjs/standard_fonts'],
    ['cmaps', 'pdfjs/cmaps'],
    ['wasm', 'pdfjs/wasm'],
    ['iccs', 'pdfjs/iccs'],
  ];
  return {
    name: 'pdfjs-daten-kopieren',
    apply: 'build',
    closeBundle() {
      const ziel = path.resolve(__dirname, 'dist');
      for (const [von, nach] of quellen) {
        const quelle = path.resolve(__dirname, 'node_modules/pdfjs-dist', von);
        if (!fs.existsSync(quelle)) continue;
        const zielOrdner = path.join(ziel, nach);
        fs.mkdirSync(zielOrdner, { recursive: true });
        for (const datei of fs.readdirSync(quelle)) {
          const pfad = path.join(quelle, datei);
          if (fs.statSync(pfad).isFile()) fs.copyFileSync(pfad, path.join(zielOrdner, datei));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfJsDaten()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});

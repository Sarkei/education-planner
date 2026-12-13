/**
 * Zeitrechnung für Kalender und WebUntis.
 *
 * WebUntis liefert Datum als `20261213` und Uhrzeit als `755`, alles in
 * Ortszeit der Schule. Der Kalender arbeitet mit ISO-Zeitstempeln in UTC.
 * Diese Datei rechnet beides ineinander, mit korrekter Sommerzeit.
 */

/** Minutenversatz von Europe/Berlin gegenüber UTC zum Zeitpunkt `utcMs`. */
export function berlinOffsetMinuten(utcMs: number): number {
  const teile = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Berlin',
    timeZoneName: 'shortOffset',
  }).formatToParts(new Date(utcMs));
  const zone = teile.find((t) => t.type === 'timeZoneName')?.value || 'GMT+1';
  const treffer = zone.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!treffer) return 60;
  const vorzeichen = treffer[1] === '-' ? -1 : 1;
  return vorzeichen * (Number(treffer[2]) * 60 + Number(treffer[3] || 0));
}

/** Ortszeit Berlin (Datum `2026-12-13`, Uhrzeit `755`) → ISO-Zeitstempel in UTC. */
export function berlinIso(datum: string, hhmm: number): string {
  const [jahr, monat, tag] = datum.split('-').map(Number);
  const stunde = Math.floor(hhmm / 100);
  const minute = hhmm % 100;
  let zeit = Date.UTC(jahr, monat - 1, tag, stunde, minute);
  const erster = berlinOffsetMinuten(zeit);
  zeit -= erster * 60_000;
  const zweiter = berlinOffsetMinuten(zeit);
  if (zweiter !== erster) zeit += (erster - zweiter) * 60_000;
  return new Date(zeit).toISOString();
}

/** Date → WebUntis-Datum `20261213`. */
export function ymd(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

/** WebUntis-Datum `20261213` → `2026-12-13`. */
export function ymdIso(datum: number): string {
  const s = String(datum);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** Pflicht-Umgebungsvariable: Ohne Wert startet der Server bewusst nicht (keine Fallback-Geheimnisse). */
export function requireEnv(name: string): string {
  const wert = process.env[name];
  if (!wert) {
    throw new Error(`Umgebungsvariable ${name} fehlt. Server startet nicht (Fallback-Geheimnisse sind entfernt).`);
  }
  return wert;
}

package com.sarkei.education.update;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;

/**
 * Wo die neueste Fassung liegt und welche installiert ist.
 *
 * Die App kommt nicht aus dem Play Store, sondern aus den Releases auf GitHub.
 * Deshalb sieht sie dort selbst nach: `tag_name` ist die Fassung, das Asset
 * `Education-<v>.apk` die Datei. Der VersionCode wird nach derselben Regel
 * gebildet wie in der CI (Haupt*10000 + Neben*100 + Patch), damit ein Vergleich
 * zweier Zahlen reicht und niemand Versionen als Text sortieren muss.
 *
 * Kein OkHttp, keine zusätzliche Abhängigkeit — HttpURLConnection genügt.
 * Alle Aufrufe sind blockierend und gehören in einen Hintergrundfaden.
 */
public final class Aktualisierung {

    /** Rückmeldung während des Ladens; läuft im Hintergrundfaden. */
    public interface Fortschritt {
        void stand(long geladen, long gesamt);
    }

    static final String REPO = "Sarkei/education-planner";
    static final String RELEASES = "https://github.com/" + REPO + "/releases";

    private static final String NEUESTE = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final String TAG = "EducationUpdate";
    private static final int TIMEOUT_MS = 15000;

    final String version;
    final int code;
    final String adresse;
    final long groesse;

    private Aktualisierung(String version, int code, String adresse, long groesse) {
        this.version = version;
        this.code = code;
        this.adresse = adresse;
        this.groesse = groesse;
    }

    /* ------------------------------------------------------------ installiert */

    private static PackageInfo eigenes(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
        } catch (Exception e) {
            return null;
        }
    }

    public static int eigenerCode(Context c) {
        PackageInfo info = eigenes(c);
        if (info == null) {
            return 0;
        }
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? (int) info.getLongVersionCode()
                : info.versionCode;
    }

    public static String eigeneVersion(Context c) {
        PackageInfo info = eigenes(c);
        return info == null || info.versionName == null ? "" : info.versionName;
    }

    /* --------------------------------------------------------------- neueste */

    /** Neueste Veröffentlichung oder null, wenn Netz oder Antwort nicht passen. */
    static Aktualisierung holeNeueste() {
        HttpURLConnection verbindung = null;
        try {
            verbindung = (HttpURLConnection) new URL(NEUESTE).openConnection();
            verbindung.setConnectTimeout(TIMEOUT_MS);
            verbindung.setReadTimeout(TIMEOUT_MS);
            verbindung.setRequestProperty("Accept", "application/vnd.github+json");
            /* GitHub weist Anfragen ohne User-Agent ab. */
            verbindung.setRequestProperty("User-Agent", "Education-Android");
            if (verbindung.getResponseCode() != 200) {
                Log.w(TAG, "Release-Abfrage: HTTP " + verbindung.getResponseCode());
                return null;
            }
            String text = lies(verbindung.getInputStream());
            JSONObject json = new JSONObject(text);

            String marke = json.optString("tag_name", "").trim();
            String version = marke.startsWith("v") || marke.startsWith("V") ? marke.substring(1) : marke;
            if (version.isEmpty()) {
                return null;
            }

            JSONArray assets = json.optJSONArray("assets");
            for (int i = 0; assets != null && i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                String name = a.optString("name", "");
                if (name.startsWith("Education-") && name.endsWith(".apk")) {
                    String adresse = a.optString("browser_download_url", "");
                    if (!adresse.isEmpty()) {
                        return new Aktualisierung(version, codeAus(version), adresse, a.optLong("size", 0L));
                    }
                }
            }

            /* Ältere Releases ohne Asset-Liste: der Pfad ist vorhersagbar. */
            return new Aktualisierung(
                    version,
                    codeAus(version),
                    RELEASES + "/download/v" + version + "/Education-" + version + ".apk",
                    0L);
        } catch (Exception e) {
            Log.w(TAG, "Release-Abfrage fehlgeschlagen", e);
            return null;
        } finally {
            if (verbindung != null) {
                verbindung.disconnect();
            }
        }
    }

    /** "4.4.6" → 40406, dieselbe Regel wie in .github/workflows/android.yml. */
    static int codeAus(String version) {
        String[] teile = version.split("\\.");
        int haupt = zahl(teile, 0);
        int neben = zahl(teile, 1);
        int patch = zahl(teile, 2);
        return haupt * 10000 + neben * 100 + patch;
    }

    private static int zahl(String[] teile, int stelle) {
        if (teile.length <= stelle) {
            return 0;
        }
        try {
            return Integer.parseInt(teile[stelle].trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    boolean istNeuer(Context c) {
        return code > eigenerCode(c);
    }

    /* ------------------------------------------------------------------ laden */

    /** Lädt die APK in den Zwischenspeicher und liefert die Datei oder null. */
    File lade(Context c, Fortschritt fortschritt) {
        File ordner = new File(c.getCacheDir(), "update");
        if (!ordner.isDirectory() && !ordner.mkdirs()) {
            Log.w(TAG, "Zwischenspeicher nicht beschreibbar");
            return null;
        }
        File[] alt = ordner.listFiles();
        if (alt != null) {
            for (File datei : alt) {
                if (!datei.delete()) {
                    Log.w(TAG, "Alte Datei bleibt liegen: " + datei.getName());
                }
            }
        }

        File ziel = new File(ordner, "Education-" + version + ".apk");
        HttpURLConnection verbindung = null;
        FileOutputStream aus = null;
        try {
            verbindung = (HttpURLConnection) new URL(adresse).openConnection();
            verbindung.setInstanceFollowRedirects(true);
            verbindung.setConnectTimeout(TIMEOUT_MS);
            verbindung.setReadTimeout(TIMEOUT_MS);
            verbindung.setRequestProperty("User-Agent", "Education-Android");
            if (verbindung.getResponseCode() != 200) {
                Log.w(TAG, "Laden: HTTP " + verbindung.getResponseCode());
                return null;
            }

            long gesamt = groesse > 0 ? groesse : verbindung.getContentLength();
            long geladen = 0L;
            aus = new FileOutputStream(ziel);
            InputStream ein = new BufferedInputStream(verbindung.getInputStream());
            byte[] puffer = new byte[16 * 1024];
            int gelesen;
            while ((gelesen = ein.read(puffer)) > 0) {
                aus.write(puffer, 0, gelesen);
                geladen += gelesen;
                if (fortschritt != null) {
                    fortschritt.stand(geladen, gesamt);
                }
            }
            aus.flush();
            if (ziel.length() == 0L) {
                return null;
            }
            return ziel;
        } catch (Exception e) {
            Log.w(TAG, "Laden fehlgeschlagen", e);
            return null;
        } finally {
            if (aus != null) {
                try {
                    aus.close();
                } catch (Exception e) {
                    Log.w(TAG, "Schließen fehlgeschlagen", e);
                }
            }
            if (verbindung != null) {
                verbindung.disconnect();
            }
            /* Halbe Dateien sind wertlos und würden einen Installationsfehler geben. */
            if (ziel.exists() && ziel.length() == 0L && !ziel.delete()) {
                Log.w(TAG, "Leere Datei bleibt liegen");
            }
        }
    }

    private static String lies(InputStream ein) {
        Scanner s = new Scanner(ein, StandardCharsets.UTF_8.name()).useDelimiter("\\A");
        String text = s.hasNext() ? s.next() : "";
        s.close();
        return text;
    }
}

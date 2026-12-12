package com.sarkei.education.update;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import com.sarkei.education.R;

import java.io.File;
import java.util.Locale;

/**
 * Ein Fenster für den ganzen Weg: nachsehen, laden, an den Installer übergeben.
 *
 * Android erlaubt keiner App, sich selbst zu ersetzen; der letzte Tipp im
 * Systemdialog bleibt. Alles davor nimmt dieses Fenster ab — ohne
 * Browser-Umweg und ohne im Release-Verzeichnis zu suchen. Ausgelöst wird es
 * aus der App über `education://update` oder aus der Update-Meldung.
 */
public class UpdateFenster extends Activity {

    private static final String TAG = "EducationUpdate";

    private static final int PRUEFEN = 0;
    private static final int LADEN = 1;
    private static final int BEREIT = 2;
    private static final int FEHLER = 3;
    private static final int AKTUELL = 4;
    private static final int ERLAUBNIS = 5;

    private TextView titel;
    private TextView status;
    private TextView knopf;
    private TextView spaeter;
    private ProgressBar balken;

    private int zustand = PRUEFEN;
    private Aktualisierung neu;
    private File datei;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_update);

        titel = findViewById(R.id.u_titel);
        status = findViewById(R.id.u_status);
        knopf = findViewById(R.id.u_knopf);
        spaeter = findViewById(R.id.u_spaeter);
        balken = findViewById(R.id.u_balken);

        spaeter.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
        knopf.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                switch (zustand) {
                    case FEHLER:
                        pruefen();
                        break;
                    case ERLAUBNIS:
                        erlaubnisOeffnen();
                        break;
                    case BEREIT:
                        installieren();
                        break;
                    case AKTUELL:
                        finish();
                        break;
                    default:
                        /* Prüfen und Laden laufen schon — ein zweiter Lauf hülfe nicht. */
                        break;
                }
            }
        });

        pruefen();
    }

    @Override
    protected void onResume() {
        super.onResume();
        /* Aus den Einstellungen zurück: die Erlaubnis kann jetzt da sein. */
        if (zustand == ERLAUBNIS && darfInstallieren()) {
            installieren();
        }
    }

    /* ------------------------------------------------------------- Ablauf */

    private void pruefen() {
        zustand = PRUEFEN;
        titel.setText(R.string.update_titel);
        status.setText(R.string.update_pruefen);
        balken.setVisibility(View.VISIBLE);
        balken.setIndeterminate(true);
        knopf.setText(R.string.update_laden);
        knopf.setEnabled(false);

        new Thread(new Runnable() {
            @Override
            public void run() {
                final Aktualisierung gefunden = Aktualisierung.holeNeueste();
                lauf(new Runnable() {
                    @Override
                    public void run() {
                        if (isFinishing()) {
                            return;
                        }
                        if (gefunden == null) {
                            keinNetz();
                        } else if (!gefunden.istNeuer(UpdateFenster.this)) {
                            aktuell();
                        } else {
                            neu = gefunden;
                            titel.setText("Education " + gefunden.version);
                            status.setText(getString(
                                    R.string.update_status_neu,
                                    Aktualisierung.eigeneVersion(UpdateFenster.this),
                                    gefunden.version));
                            laden();
                        }
                    }
                });
            }
        }, "update-pruefung").start();
    }

    private void laden() {
        zustand = LADEN;
        balken.setIndeterminate(false);
        balken.setMax(1000);
        balken.setProgress(0);
        balken.setVisibility(View.VISIBLE);
        knopf.setText(R.string.update_laden);
        knopf.setEnabled(false);

        new Thread(new Runnable() {
            @Override
            public void run() {
                final File geladen = neu.lade(UpdateFenster.this, new Aktualisierung.Fortschritt() {
                    @Override
                    public void stand(final long schon, final long gesamt) {
                        lauf(new Runnable() {
                            @Override
                            public void run() {
                                if (isFinishing() || zustand != LADEN) {
                                    return;
                                }
                                if (gesamt > 0) {
                                    balken.setProgress((int) Math.min(1000L, schon * 1000L / gesamt));
                                    status.setText(getString(
                                            R.string.update_status_laedt, megabyte(schon), megabyte(gesamt)));
                                } else {
                                    status.setText(getString(R.string.update_status_laedt_offen, megabyte(schon)));
                                }
                            }
                        });
                    }
                });
                lauf(new Runnable() {
                    @Override
                    public void run() {
                        if (isFinishing()) {
                            return;
                        }
                        if (geladen == null) {
                            fehler();
                        } else {
                            datei = geladen;
                            zustand = BEREIT;
                            balken.setProgress(1000);
                            status.setText(R.string.update_status_fertig);
                            knopf.setText(R.string.update_laden);
                            knopf.setEnabled(true);
                            installieren();
                        }
                    }
                });
            }
        }, "update-laden").start();
    }

    private void installieren() {
        if (datei == null || !datei.exists() || datei.length() == 0L) {
            fehler();
            return;
        }
        if (!darfInstallieren()) {
            zustand = ERLAUBNIS;
            balken.setVisibility(View.GONE);
            status.setText(R.string.update_status_erlaubnis);
            knopf.setText(R.string.update_erlauben);
            knopf.setEnabled(true);
            return;
        }

        Uri paket = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", datei);
        Intent installer = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(paket, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(installer);
            UpdateHinweis.entferne(this);
            finish();
        } catch (ActivityNotFoundException e) {
            Log.w(TAG, "Kein Installer gefunden", e);
            fehler();
        }
    }

    /* ------------------------------------------------------------- Zustände */

    private void keinNetz() {
        zustand = FEHLER;
        balken.setVisibility(View.GONE);
        status.setText(R.string.update_status_kein_netz);
        knopf.setText(R.string.update_erneut);
        knopf.setEnabled(true);
    }

    private void fehler() {
        zustand = FEHLER;
        balken.setVisibility(View.GONE);
        status.setText(R.string.update_status_fehler);
        knopf.setText(R.string.update_erneut);
        knopf.setEnabled(true);
        /* Zweiter Weg, wenn das Laden an dieser Stelle klemmt: der Browser kann es. */
        spaeter.setText(R.string.update_im_browser);
        spaeter.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Aktualisierung.RELEASES)));
                finish();
            }
        });
    }

    private void aktuell() {
        zustand = AKTUELL;
        balken.setVisibility(View.GONE);
        /* Die eigene Fassung nennen, nicht die von GitHub: sind beide gleich,
           ist "4.4.6 ist die neueste" richtiger als jede fremde Zahl. */
        status.setText(getString(R.string.update_status_aktuell, Aktualisierung.eigeneVersion(this)));
        knopf.setText(R.string.update_schliessen);
        knopf.setEnabled(true);
        UpdateHinweis.entferne(this);
    }

    private void erlaubnisOeffnen() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            installieren();
            return;
        }
        try {
            startActivity(new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())));
        } catch (ActivityNotFoundException e) {
            /* Ältere Oberflächen kennen den Sprung nicht — Liste der Apps genügt. */
            startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS));
        }
    }

    private boolean darfInstallieren() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return true;
        }
        return getPackageManager().canRequestPackageInstalls();
    }

    /* --------------------------------------------------------------- Hilfen */

    private void lauf(Runnable r) {
        runOnUiThread(r);
    }

    private static String megabyte(long byte_) {
        return String.format(Locale.GERMANY, "%.1f MB", byte_ / 1048576.0);
    }
}

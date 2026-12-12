package com.sarkei.education.update;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import com.sarkei.education.R;

/**
 * Meldet, wenn auf GitHub eine neuere Fassung liegt.
 *
 * Der Hinweis erscheint beim Start der App und nicht im Web: das Web kennt die
 * installierte APK nicht, die App kennt GitHub nicht ohne diesen Weg. Eine
 * Meldung in der Leiste ist der einzige Ort, an dem beides zusammenkommt, ohne
 * dass Tim im Profil nachsehen muss.
 */
public final class UpdateHinweis {

    private static final String KANAL = "updates";
    private static final int KENNUNG = 4207;
    private static final int ANFRAGE = 4201;

    private UpdateHinweis() {
    }

    /** Nach dem Start der App: still nachsehen und nur bei Neuem melden. */
    public static void pruefeLeise(final Context context) {
        final Context app = context.getApplicationContext();
        /* Höchstens einmal pro Stunde — ein Start mehr soll kein Netz kosten. */
        SharedPreferences ablage = app.getSharedPreferences("education_update", Context.MODE_PRIVATE);
        long jetzt = System.currentTimeMillis();
        if (jetzt - ablage.getLong("geprueft", 0L) < 3600_000L) {
            return;
        }
        ablage.edit().putLong("geprueft", jetzt).apply();

        new Thread(new Runnable() {
            @Override
            public void run() {
                Aktualisierung neu = Aktualisierung.holeNeueste();
                if (neu == null || !neu.istNeuer(app)) {
                    entferne(app);
                    return;
                }
                zeige(app, neu);
            }
        }, "update-pruefung").start();
    }

    private static void zeige(Context c, Aktualisierung a) {
        NotificationManager manager = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel kanal = new NotificationChannel(
                    KANAL, c.getString(R.string.update_kanal), NotificationManager.IMPORTANCE_DEFAULT);
            kanal.setDescription(c.getString(R.string.update_kanal_beschreibung));
            kanal.setShowBadge(true);
            manager.createNotificationChannel(kanal);
        }

        Intent oeffnen = new Intent(c, UpdateFenster.class);
        oeffnen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent absicht = PendingIntent.getActivity(
                c, ANFRAGE, oeffnen, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(c, KANAL);
        } else {
            b = new Notification.Builder(c);
            b.setPriority(Notification.PRIORITY_DEFAULT);
        }
        b.setSmallIcon(R.drawable.ic_notification_icon)
                .setContentTitle(c.getString(R.string.update_benachrichtigung_titel, a.version))
                .setContentText(c.getString(R.string.update_benachrichtigung_text))
                .setStyle(new Notification.BigTextStyle().bigText(c.getString(R.string.update_benachrichtigung_text)))
                .setContentIntent(absicht)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_RECOMMENDATION);

        manager.notify(KENNUNG, b.build());
    }

    static void entferne(Context c) {
        NotificationManager manager = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(KENNUNG);
        }
    }
}

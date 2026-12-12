/*
 * Start der App. Zwei Aufgaben ueber die Vorlage hinaus:
 * die installierte APK-Fassung an das Web melden und still nach einer neuen
 * Fassung auf GitHub sehen.
 */
package com.sarkei.education;

import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import com.sarkei.education.update.Aktualisierung;
import com.sarkei.education.update.UpdateHinweis;

public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        /* Auf Android 8.0 und aelter stuerzt die feste Ausrichtung mit dem
           transparenten Hintergrund ab — dort bleibt es beim Systemwert. */
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.O) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    @Override
    protected Uri getLaunchingUrl() {
        Uri uri = super.getLaunchingUrl();
        /* Das Web kennt die installierte APK nicht; ohne diesen Parameter
           koennte das Profil „App x · Web y" nicht anzeigen. */
        String version = Aktualisierung.eigeneVersion(this);
        if (version == null || version.isEmpty()) {
            return uri;
        }
        return uri.buildUpon()
                .appendQueryParameter("apk", version)
                .appendQueryParameter("apkc", String.valueOf(Aktualisierung.eigenerCode(this)))
                .build();
    }

    @Override
    protected void onStart() {
        super.onStart();
        UpdateHinweis.pruefeLeise(this);
    }
}

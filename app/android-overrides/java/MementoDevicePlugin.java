package io.github.katergaris.memento;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Funzioni del telefono che i plugin di npm non danno: schermo bloccato in
// verticale (carta d'imbarco aperta) e prossimo volo sul widget.
@CapacitorPlugin(name = "MementoDevice")
public class MementoDevicePlugin extends Plugin {

    private void orientation(int value) {
        Activity a = getActivity();
        if (a != null) a.runOnUiThread(() -> a.setRequestedOrientation(value));
    }

    @PluginMethod
    public void lockPortrait(PluginCall call) {
        orientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        call.resolve();
    }

    @PluginMethod
    public void unlockOrientation(PluginCall call) {
        orientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        call.resolve();
    }

    // Solo tratta, orario e id della carta: il resto dell'archivio resta
    // nell'app. "until" = fine del giorno del volo (millisecondi).
    @PluginMethod
    public void setWidgetFlight(PluginCall call) {
        Context c = getContext();
        Double until = call.getDouble("until", 0.0);
        c.getSharedPreferences(MementoWidget.PREFS, Context.MODE_PRIVATE).edit()
            .putString("flight_id", call.getString("id", ""))
            .putString("flight_title", call.getString("title", ""))
            .putString("flight_sub", call.getString("sub", ""))
            .putLong("flight_until", until == null ? 0L : until.longValue())
            .apply();
        MementoWidget.refresh(c);
        call.resolve();
    }

    @PluginMethod
    public void clearWidgetFlight(PluginCall call) {
        Context c = getContext();
        SharedPreferences p = c.getSharedPreferences(MementoWidget.PREFS, Context.MODE_PRIVATE);
        if (p.contains("flight_id")) {
            p.edit().remove("flight_id").remove("flight_title").remove("flight_sub").remove("flight_until").apply();
            MementoWidget.refresh(c);
        }
        call.resolve();
    }
}

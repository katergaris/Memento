package io.github.katergaris.memento;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import org.json.JSONArray;

// Funzioni del telefono che i plugin di npm non danno: schermo bloccato in
// verticale (carta d'imbarco aperta), prossimo volo sul widget e lettura
// della pagina pubblica dello stato del volo (FlightView).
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

    // Prossimo volo per il widget Oggi: tratta, data, orario, posto, id della
    // carta, indirizzi per lo stato del volo e le indicazioni, e l'immagine del
    // codice della carta d'imbarco (PNG in base64, salvata nei file privati
    // dell'app). Il widget lo mostra tra "from" (mezzanotte del giorno prima)
    // e "until" (fine del giorno del volo), in millisecondi.
    @PluginMethod
    public void setWidgetFlight(PluginCall call) {
        Context c = getContext();
        Double from = call.getDouble("from", 0.0);
        Double until = call.getDouble("until", 0.0);
        WidgetData.prefs(c).edit()
            .putString("flight_id", call.getString("id", ""))
            .putString("flight_title", call.getString("title", ""))
            .putString("flight_sub", call.getString("sub", ""))
            .putString("flight_seat", call.getString("seat", ""))
            .putString("flight_status", call.getString("status", ""))
            .putString("flight_maps", call.getString("maps", ""))
            .putLong("flight_from", from == null ? 0L : from.longValue())
            .putLong("flight_until", until == null ? 0L : until.longValue())
            .apply();
        String code = call.getString("code", "");
        File f = new File(c.getFilesDir(), MementoWidget.CODE_FILE);
        if (code == null || code.isEmpty()) {
            if (f.exists()) f.delete();
        } else {
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(Base64.decode(code, Base64.DEFAULT));
            } catch (Exception e) {
                if (f.exists()) f.delete();
            }
        }
        MementoWidget.refresh(c);
        call.resolve();
    }

    @PluginMethod
    public void clearWidgetFlight(PluginCall call) {
        Context c = getContext();
        SharedPreferences p = WidgetData.prefs(c);
        File f = new File(c.getFilesDir(), MementoWidget.CODE_FILE);
        if (p.contains("flight_id") || f.exists()) {
            p.edit().remove("flight_id").remove("flight_title").remove("flight_sub").remove("flight_seat")
                .remove("flight_status").remove("flight_maps").remove("flight_from").remove("flight_until").apply();
            if (f.exists()) f.delete();
            MementoWidget.refresh(c);
        }
        call.resolve();
    }

    // Copia ridotta di note e impegni per i widget Note, Impegni e Oggi
    // (JSON preparato dall'app). Con l'interruttore spento arriva vuota.
    @PluginMethod
    public void setWidgetData(PluginCall call) {
        Context c = getContext();
        String data = call.getString("data", "{}");
        WidgetData.prefs(c).edit().putString("data", data == null ? "{}" : data).apply();
        WidgetData.refreshAll(c);
        call.resolve();
    }

    // Apre la pagina dello stato del volo in una finestra invisibile (sotto
    // quella dell'app), aspetta che il sito carichi i dati e restituisce il
    // testo della pagina; la lettura dei valori la fa flightview.js. Solo
    // pagine di FlightView: non e' un browser nascosto qualunque.
    @PluginMethod
    public void readPage(PluginCall call) {
        String url = call.getString("url", "");
        int timeout = call.getInt("timeout", 20000);
        Activity a = getActivity();
        if (url == null || !url.startsWith("https://www.flightview.com/flight-tracker/") || a == null) {
            call.reject("indirizzo non ammesso");
            return;
        }
        a.runOnUiThread(() -> {
            ViewGroup root = a.findViewById(android.R.id.content);
            WebView w = new WebView(a);
            w.getSettings().setJavaScriptEnabled(true);
            w.getSettings().setDomStorageEnabled(true);
            w.getSettings().setBlockNetworkImage(true);
            w.setAlpha(0f);
            w.setFocusable(false);
            root.addView(w, 0, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            Handler h = new Handler(Looper.getMainLooper());
            long start = System.currentTimeMillis();
            Runnable[] poll = new Runnable[1];
            poll[0] = () -> w.evaluateJavascript("document.body ? document.body.innerText : ''", (value) -> {
                String text = "";
                try { text = new JSONArray("[" + value + "]").optString(0, ""); } catch (Exception e) { text = ""; }
                boolean ready = (text.contains("FLIGHT STATUS") && text.contains("Scheduled Time")) || text.contains("unable to find any flights");
                if (ready || System.currentTimeMillis() - start > timeout) {
                    root.removeView(w);
                    w.destroy();
                    JSObject r = new JSObject();
                    r.put("text", text);
                    r.put("complete", ready);
                    call.resolve(r);
                } else {
                    h.postDelayed(poll[0], 1000);
                }
            });
            w.loadUrl(url);
            h.postDelayed(poll[0], 2000);
        });
    }
}

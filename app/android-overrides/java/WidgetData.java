package io.github.katergaris.memento;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;
import org.json.JSONObject;

// Dati e funzioni comuni dei tre widget. L'app scrive qui (plugin
// MementoDevice) una copia ridotta di note e impegni a ogni modifica e quando
// si torna nell'app; i widget la leggono anche ad app chiusa o bloccata.
// Con l'interruttore "Note e impegni nei widget" spento la copia e' vuota.
final class WidgetData {

    static final String PREFS = "memento_widget";

    private WidgetData() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static JSONObject data(Context c) {
        try {
            return new JSONObject(prefs(c).getString("data", "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    // Apre l'app su un indirizzo memento://
    static PendingIntent open(Context c, String target, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("memento://" + target), c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // Apre una pagina web o le mappe (stato del volo, indicazioni).
    static PendingIntent web(Context c, String url, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // Modello per le righe degli elenchi: ogni riga aggiunge il suo indirizzo.
    static PendingIntent template(Context c, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setClass(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getActivity(c, code, i, flags);
    }

    static Intent fill(String target) {
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setData(Uri.parse("memento://" + target));
        return i;
    }

    static void refreshAll(Context c) {
        MementoWidget.refresh(c);
        MementoNotesWidget.refresh(c);
        MementoAgendaWidget.refresh(c);
    }

    // Giorni da oggi per una data "AAAA-MM-GG" (negativo = passata).
    static int daysFromToday(String iso) {
        try {
            String[] p = iso.substring(0, 10).split("-");
            Calendar d = Calendar.getInstance();
            d.clear();
            d.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2]));
            Calendar t = Calendar.getInstance();
            Calendar today = Calendar.getInstance();
            today.clear();
            today.set(t.get(Calendar.YEAR), t.get(Calendar.MONTH), t.get(Calendar.DAY_OF_MONTH));
            return (int) Math.round((d.getTimeInMillis() - today.getTimeInMillis()) / 86400000.0);
        } catch (Exception e) {
            return 9999;
        }
    }

    // "Oggi", "Domani" o "mar 9 dic".
    static String dayLabel(Context c, String iso) {
        int days = daysFromToday(iso);
        if (days == 0) return c.getString(R.string.widget_today);
        if (days == 1) return c.getString(R.string.widget_tomorrow);
        try {
            String[] p = iso.substring(0, 10).split("-");
            Calendar d = Calendar.getInstance();
            d.clear();
            d.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2]));
            return cap(new SimpleDateFormat("EEE d MMM", Locale.getDefault()).format(d.getTime()).replace(".", ""));
        } catch (Exception e) {
            return iso;
        }
    }

    static String todayTitle() {
        return cap(new SimpleDateFormat("EEEE d MMMM", Locale.getDefault()).format(Calendar.getInstance().getTime()));
    }

    static String cap(String s) {
        return s == null || s.isEmpty() ? "" : s.substring(0, 1).toUpperCase(Locale.getDefault()) + s.substring(1);
    }

    // Sfondo della nota per il nome della tinta (stessi nomi dell'app).
    static int noteBackground(String color) {
        if (color == null) return R.drawable.memento_note_default;
        switch (color) {
            case "coral": return R.drawable.memento_note_coral;
            case "orange": return R.drawable.memento_note_orange;
            case "yellow": return R.drawable.memento_note_yellow;
            case "green": return R.drawable.memento_note_green;
            case "sky": return R.drawable.memento_note_sky;
            case "blue": return R.drawable.memento_note_blue;
            case "purple": return R.drawable.memento_note_purple;
            case "pink": return R.drawable.memento_note_pink;
            case "sand": return R.drawable.memento_note_sand;
            case "grey": return R.drawable.memento_note_grey;
            default: return R.drawable.memento_note_default;
        }
    }
}

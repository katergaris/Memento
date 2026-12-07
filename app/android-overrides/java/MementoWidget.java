package io.github.katergaris.memento;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

// Widget con tre tasti (Nuova nota, Carte, Ricevi con QR) che aprono l'app con
// un indirizzo memento://. Dal giorno prima di un volo fino alla fine del
// giorno del volo, al posto di "Carte" c'e' il volo (tratta e orario): il
// tocco apre la carta d'imbarco. Nessun altro dato dell'archivio esce dall'app.
public class MementoWidget extends AppWidgetProvider {

    static final String PREFS = "memento_widget";

    private static PendingIntent open(Context context, String target, int code) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("memento://" + target), context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, MementoWidget.class));
        if (ids.length > 0) draw(context, manager, ids);
    }

    private static void draw(Context context, AppWidgetManager manager, int[] ids) {
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String flightId = p.getString("flight_id", "");
        long now = System.currentTimeMillis();
        boolean flight = !flightId.isEmpty() && p.getLong("flight_from", 0L) <= now && p.getLong("flight_until", 0L) > now;
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.memento_widget);
            views.setOnClickPendingIntent(R.id.w_note, open(context, "nota", 1));
            views.setOnClickPendingIntent(R.id.w_cards, open(context, "carte", 2));
            views.setOnClickPendingIntent(R.id.w_receive, open(context, "ricevi", 3));
            views.setViewVisibility(R.id.w_cards, flight ? View.GONE : View.VISIBLE);
            views.setViewVisibility(R.id.w_flight, flight ? View.VISIBLE : View.GONE);
            if (flight) {
                views.setTextViewText(R.id.w_flight_title, p.getString("flight_title", ""));
                views.setTextViewText(R.id.w_flight_sub, p.getString("flight_sub", ""));
                views.setOnClickPendingIntent(R.id.w_flight, open(context, "carta/" + flightId, 4));
            }
            manager.updateAppWidget(id, views);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        draw(context, manager, ids);
    }
}

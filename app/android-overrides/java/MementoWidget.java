package io.github.katergaris.memento;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.view.View;
import android.widget.RemoteViews;
import java.io.File;
import org.json.JSONArray;
import org.json.JSONObject;

// Widget "Oggi" (4x2): la data, i prossimi impegni e i tasti piu' usati
// (Nuova nota, Nuova scadenza, Carte, Ricevi). Dal giorno prima di un volo
// fino alla fine del giorno del volo mostra il volo con il codice della carta
// d'imbarco gia' pronto da far leggere, e i tasti Carta, Stato del volo e
// Indicazioni per l'aeroporto. Si ridisegna da solo ogni mezz'ora.
public class MementoWidget extends AppWidgetProvider {

    static final String PREFS = WidgetData.PREFS;
    static final String CODE_FILE = "widget_code.png";

    private static final int[][] LINES = {
        { R.id.w_l1, R.id.w_l1_day, R.id.w_l1_text },
        { R.id.w_l2, R.id.w_l2_day, R.id.w_l2_text },
        { R.id.w_l3, R.id.w_l3_day, R.id.w_l3_text },
    };

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, MementoWidget.class));
        if (ids.length > 0) draw(context, manager, ids);
    }

    private static Bitmap code(Context c) {
        File f = new File(c.getFilesDir(), CODE_FILE);
        if (!f.exists()) return null;
        try {
            Bitmap b = BitmapFactory.decodeFile(f.getAbsolutePath());
            if (b == null) return null;
            // Le immagini dei widget hanno un limite di memoria: al massimo 640 px.
            int max = Math.max(b.getWidth(), b.getHeight());
            if (max > 640) {
                float k = 640f / max;
                b = Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * k), Math.round(b.getHeight() * k), false);
            }
            return b;
        } catch (Exception e) {
            return null;
        }
    }

    private static void draw(Context context, AppWidgetManager manager, int[] ids) {
        SharedPreferences p = WidgetData.prefs(context);
        String flightId = p.getString("flight_id", "");
        long now = System.currentTimeMillis();
        boolean flight = !flightId.isEmpty() && p.getLong("flight_from", 0L) <= now && p.getLong("flight_until", 0L) > now;
        JSONObject data = WidgetData.data(context);
        Bitmap bmp = flight ? code(context) : null;

        for (int id : ids) {
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.memento_widget);
            v.setTextViewText(R.id.w_date, WidgetData.todayTitle());
            v.setOnClickPendingIntent(R.id.w_date, WidgetData.open(context, "oggi", 1));
            v.setViewVisibility(R.id.w_normal, flight ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R.id.w_buttons, flight ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R.id.w_flight, flight ? View.VISIBLE : View.GONE);
            v.setViewVisibility(R.id.w_flight_buttons, flight ? View.VISIBLE : View.GONE);

            if (flight) {
                {
                    v.setTextViewText(R.id.w_f_title, p.getString("flight_title", ""));
                    v.setTextViewText(R.id.w_f_sub, p.getString("flight_sub", ""));
                    String seat = p.getString("flight_seat", "");
                    v.setTextViewText(R.id.w_f_seat, seat);
                    v.setViewVisibility(R.id.w_f_seat, seat.isEmpty() ? View.GONE : View.VISIBLE);
                    v.setOnClickPendingIntent(R.id.w_flight, WidgetData.open(context, "carta/" + flightId, 4));
                    v.setOnClickPendingIntent(R.id.w_f_open, WidgetData.open(context, "carta/" + flightId, 5));
                    String status = p.getString("flight_status", "");
                    String maps = p.getString("flight_maps", "");
                    v.setViewVisibility(R.id.w_f_status, status.isEmpty() ? View.GONE : View.VISIBLE);
                    v.setViewVisibility(R.id.w_f_maps, maps.isEmpty() ? View.GONE : View.VISIBLE);
                    if (!status.isEmpty()) v.setOnClickPendingIntent(R.id.w_f_status, WidgetData.web(context, status, 6));
                    if (!maps.isEmpty()) v.setOnClickPendingIntent(R.id.w_f_maps, WidgetData.web(context, maps, 7));
                    if (bmp != null) {
                        v.setImageViewBitmap(R.id.w_f_code, bmp);
                        v.setViewVisibility(R.id.w_f_codebox, View.VISIBLE);
                        v.setOnClickPendingIntent(R.id.w_f_codebox, WidgetData.open(context, "carta/" + flightId, 8));
                    } else {
                        v.setViewVisibility(R.id.w_f_codebox, View.GONE);
                    }
                }
            } else {
                // Prossimi impegni (da oggi in poi), al massimo tre righe.
                JSONArray agenda = data.optBoolean("show", true) ? data.optJSONArray("agenda") : null;
                int n = 0;
                if (agenda != null) {
                    for (int i = 0; i < agenda.length() && n < LINES.length; i++) {
                        JSONObject o = agenda.optJSONObject(i);
                        if (o == null) continue;
                        String date = o.optString("date", "");
                        if (date.length() < 10 || WidgetData.daysFromToday(date) < 0) continue;
                        String time = o.optString("time", "");
                        String day = WidgetData.dayLabel(context, date) + (time.isEmpty() ? "" : " " + time);
                        v.setViewVisibility(LINES[n][0], View.VISIBLE);
                        v.setTextViewText(LINES[n][1], day);
                        v.setTextViewText(LINES[n][2], o.optString("label", ""));
                        v.setOnClickPendingIntent(LINES[n][0], WidgetData.open(context, o.optString("target", "impegni"), 40 + n));
                        n++;
                    }
                }
                for (int i = n; i < LINES.length; i++) v.setViewVisibility(LINES[i][0], View.GONE);
                v.setViewVisibility(R.id.w_none, n == 0 ? View.VISIBLE : View.GONE);
                v.setTextViewText(R.id.w_none, context.getString(data.optBoolean("show", true) ? R.string.widget_agenda_empty : R.string.widget_hidden));
                v.setOnClickPendingIntent(R.id.w_none, WidgetData.open(context, "impegni", 9));
                v.setOnClickPendingIntent(R.id.w_note, WidgetData.open(context, "nota", 10));
                v.setOnClickPendingIntent(R.id.w_task, WidgetData.open(context, "scadenza", 11));
                v.setOnClickPendingIntent(R.id.w_cards, WidgetData.open(context, "carte", 12));
                v.setOnClickPendingIntent(R.id.w_receive, WidgetData.open(context, "ricevi", 13));
            }
            manager.updateAppWidget(id, v);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        draw(context, manager, ids);
    }
}

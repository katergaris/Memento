package io.github.katergaris.memento;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

// Widget "Impegni": scadenze, rinnovi, consegne dei progetti e documenti in
// scadenza dei prossimi giorni, divisi per giorno (Oggi, Domani, ...).
// Tocco su una riga = apre la voce; "+" = nuova scadenza.
public class MementoAgendaWidget extends AppWidgetProvider {

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, MementoAgendaWidget.class));
        if (ids.length == 0) return;
        draw(c, m, ids);
        m.notifyAppWidgetViewDataChanged(ids, R.id.wa_list);
    }

    static void draw(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.memento_widget_agenda);
            v.setTextViewText(R.id.wa_date, WidgetData.todayTitle());
            Intent svc = new Intent(c, MementoListService.class);
            svc.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            svc.putExtra("kind", "agenda");
            svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
            v.setRemoteAdapter(R.id.wa_list, svc);
            v.setEmptyView(R.id.wa_list, R.id.wa_empty);
            v.setTextViewText(R.id.wa_empty, c.getString(WidgetData.data(c).optBoolean("show", true) ? R.string.widget_agenda_empty : R.string.widget_hidden));
            v.setPendingIntentTemplate(R.id.wa_list, WidgetData.template(c, 300 + (id % 1000)));
            v.setOnClickPendingIntent(R.id.wa_head, WidgetData.open(c, "impegni", 31));
            v.setOnClickPendingIntent(R.id.wa_empty, WidgetData.open(c, "impegni", 32));
            v.setOnClickPendingIntent(R.id.wa_new, WidgetData.open(c, "scadenza", 33));
            m.updateAppWidget(id, v);
        }
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        draw(c, m, ids);
        m.notifyAppWidgetViewDataChanged(ids, R.id.wa_list);
    }
}

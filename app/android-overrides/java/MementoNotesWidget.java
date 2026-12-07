package io.github.katergaris.memento;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

// Widget "Note" come quello di Keep: elenco delle note (fissate prima) con i
// loro colori, tocco = apre la nota; in alto "Nuova lista" e "Nuova nota".
public class MementoNotesWidget extends AppWidgetProvider {

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, MementoNotesWidget.class));
        if (ids.length == 0) return;
        draw(c, m, ids);
        m.notifyAppWidgetViewDataChanged(ids, R.id.wn_list);
    }

    static void draw(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.memento_widget_notes);
            Intent svc = new Intent(c, MementoListService.class);
            svc.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            svc.putExtra("kind", "notes");
            svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
            v.setRemoteAdapter(R.id.wn_list, svc);
            v.setEmptyView(R.id.wn_list, R.id.wn_empty);
            v.setTextViewText(R.id.wn_empty, c.getString(WidgetData.data(c).optBoolean("show", true) ? R.string.widget_notes_empty : R.string.widget_hidden));
            v.setPendingIntentTemplate(R.id.wn_list, WidgetData.template(c, 200 + (id % 1000)));
            v.setOnClickPendingIntent(R.id.wn_title, WidgetData.open(c, "note", 21));
            v.setOnClickPendingIntent(R.id.wn_empty, WidgetData.open(c, "nota", 22));
            v.setOnClickPendingIntent(R.id.wn_new_list, WidgetData.open(c, "lista", 23));
            v.setOnClickPendingIntent(R.id.wn_new_note, WidgetData.open(c, "nota", 24));
            m.updateAppWidget(id, v);
        }
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        draw(c, m, ids);
        m.notifyAppWidgetViewDataChanged(ids, R.id.wn_list);
    }
}

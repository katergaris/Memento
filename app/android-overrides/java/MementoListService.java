package io.github.katergaris.memento;

import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

// Righe degli elenchi dei widget Note e Impegni, lette dalla copia salvata
// dall'app (WidgetData). Nessun accesso all'archivio cifrato.
public class MementoListService extends RemoteViewsService {

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext(), intent.getStringExtra("kind"));
    }

    static class Factory implements RemoteViewsFactory {
        private final Context c;
        private final boolean notes;
        private final List<JSONObject> rows = new ArrayList<>();

        Factory(Context c, String kind) {
            this.c = c;
            this.notes = "notes".equals(kind);
        }

        @Override public void onCreate() {}
        @Override public void onDestroy() { rows.clear(); }

        @Override
        public void onDataSetChanged() {
            rows.clear();
            JSONObject d = WidgetData.data(c);
            if (!d.optBoolean("show", true)) return;
            JSONArray list = d.optJSONArray(notes ? "notes" : "agenda");
            if (list == null) return;
            String lastDay = null;
            for (int i = 0; i < list.length() && rows.size() < 40; i++) {
                JSONObject o = list.optJSONObject(i);
                if (o == null) continue;
                if (notes) { rows.add(o); continue; }
                // Impegni: niente giorni passati (la copia puo' essere di ieri),
                // un'intestazione a ogni giorno nuovo.
                String date = o.optString("date", "");
                if (date.length() < 10 || WidgetData.daysFromToday(date) < 0) continue;
                String day = date.substring(0, 10);
                if (!day.equals(lastDay)) {
                    JSONObject h = new JSONObject();
                    try { h.put("header", WidgetData.dayLabel(c, day)); } catch (Exception e) { /* niente */ }
                    rows.add(h);
                    lastDay = day;
                }
                rows.add(o);
            }
        }

        @Override public int getCount() { return rows.size(); }
        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 3; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return false; }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= rows.size()) return null;
            JSONObject o = rows.get(position);
            if (notes) return noteRow(o);
            if (o.has("header")) {
                RemoteViews h = new RemoteViews(c.getPackageName(), R.layout.memento_widget_agenda_day);
                h.setTextViewText(R.id.wad_text, o.optString("header"));
                return h;
            }
            return agendaRow(o);
        }

        private RemoteViews noteRow(JSONObject o) {
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.memento_widget_note_item);
            r.setImageViewResource(R.id.wni_bg, WidgetData.noteBackground(o.optString("color", "")));
            String title = o.optString("title", "");
            String text = o.optString("text", "");
            r.setTextViewText(R.id.wni_title, title);
            r.setViewVisibility(R.id.wni_title, title.isEmpty() ? View.GONE : View.VISIBLE);
            r.setTextViewText(R.id.wni_text, text);
            r.setViewVisibility(R.id.wni_text, text.isEmpty() ? View.GONE : View.VISIBLE);
            r.setViewVisibility(R.id.wni_pin, o.optBoolean("pinned", false) ? View.VISIBLE : View.GONE);
            r.setOnClickFillInIntent(R.id.wni_root, WidgetData.fill("nota/" + o.optString("id", "")));
            return r;
        }

        private RemoteViews agendaRow(JSONObject o) {
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.memento_widget_agenda_item);
            String time = o.optString("time", "");
            r.setTextViewText(R.id.wai_time, time);
            r.setViewVisibility(R.id.wai_time, time.isEmpty() ? View.INVISIBLE : View.VISIBLE);
            r.setTextViewText(R.id.wai_label, o.optString("label", ""));
            String kind = o.optString("kind", "");
            r.setTextViewText(R.id.wai_kind, kind);
            r.setViewVisibility(R.id.wai_kind, kind.isEmpty() ? View.GONE : View.VISIBLE);
            r.setOnClickFillInIntent(R.id.wai_root, WidgetData.fill(o.optString("target", "impegni")));
            return r;
        }
    }
}

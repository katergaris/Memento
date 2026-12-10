package io.github.katergaris.memento;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;

// "Condividi -> Memento" dalle altre app: testo, link, foto e file.
// I file si copiano nella cache dell'app (cartella shared/, svuotata a ogni
// nuova condivisione) e la pagina li legge con Capacitor.convertFileSrc.
// La condivisione resta in attesa finche' la pagina non chiama clear(), cioe'
// finche' il foglio "Salva in Memento" non e' stato mostrato: se intanto la
// pagina si ricarica (blocco automatico) la si ritrova con take().
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {

    private static final long MAX_BYTES = 100L * 1024 * 1024; // 100 MB per file
    private JSObject pending = null;

    @Override
    public void load() {
        handle(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        // Una sola volta: ricreando l'attivita' (rotazione, ritorno) non si ripete.
        getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        JSObject data = new JSObject();
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        String title = intent.getStringExtra(Intent.EXTRA_TITLE);
        data.put("text", text == null ? "" : text.toString());
        data.put("subject", subject != null ? subject : (title != null ? title : ""));
        JSArray files = new JSArray();
        ArrayList<Uri> uris = new ArrayList<>();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            } else {
                Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) uris.add(u);
            }
        } catch (Exception ignored) {
            // extra di tipo inatteso: si tiene il solo testo
        }
        File dir = new File(getContext().getCacheDir(), "shared");
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        int n = 0;
        for (Uri u : uris) {
            JSObject f = copy(u, dir, n++, intent.getType());
            if (f != null) files.put(f);
        }
        data.put("files", files);
        data.put("id", System.currentTimeMillis());
        if (data.getString("text", "").isEmpty() && files.length() == 0) return;
        pending = data;
        notifyListeners("shared", data, true);
    }

    private JSObject copy(Uri uri, File dir, int n, String fallbackType) {
        ContentResolver cr = getContext().getContentResolver();
        String name = null;
        long size = -1;
        try (Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0) name = c.getString(i);
                int s = c.getColumnIndex(OpenableColumns.SIZE);
                if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
            }
        } catch (Exception ignored) {
            // alcuni fornitori non rispondono alla query: si va avanti col nome di ripiego
        }
        String mime = cr.getType(uri);
        if (mime == null) mime = fallbackType != null && !fallbackType.contains("*") ? fallbackType : "application/octet-stream";
        if (name == null || name.trim().isEmpty()) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
            name = "condiviso-" + (n + 1) + (ext != null ? "." + ext : "");
        }
        if (size > MAX_BYTES) return null;
        // Nome sicuro sul disco; quello vero torna alla pagina.
        File out = new File(dir, n + "-" + name.replaceAll("[^A-Za-z0-9._-]", "_"));
        long total = 0;
        try (InputStream in = cr.openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
            if (in == null) return null;
            byte[] buf = new byte[64 * 1024];
            int r;
            while ((r = in.read(buf)) > 0) {
                total += r;
                if (total > MAX_BYTES) { os.close(); out.delete(); return null; }
                os.write(buf, 0, r);
            }
        } catch (Exception e) {
            out.delete();
            return null;
        }
        JSObject f = new JSObject();
        f.put("name", name);
        f.put("mime", mime);
        f.put("size", total);
        f.put("path", Uri.fromFile(out).toString());
        return f;
    }

    // Restituisce la condivisione in attesa (o niente), senza toglierla.
    @PluginMethod
    public void take(PluginCall call) {
        JSObject r = new JSObject();
        if (pending != null) r.put("share", pending);
        call.resolve(r);
    }

    // Foglio mostrato e file gia' letti dalla pagina: via l'attesa e le copie.
    @PluginMethod
    public void clear(PluginCall call) {
        pending = null;
        File[] old = new File(getContext().getCacheDir(), "shared").listFiles();
        if (old != null) for (File f : old) f.delete();
        call.resolve();
    }
}

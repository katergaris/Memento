package io.github.katergaris.memento;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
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
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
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

    // Schermo protetto: niente screenshot, registrazione dello schermo e
    // anteprima nell'elenco delle app recenti (FLAG_SECURE).
    @PluginMethod
    public void setSecure(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        Activity a = getActivity();
        if (a != null) a.runOnUiThread(() -> {
            if (on) a.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
            else a.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        });
        call.resolve();
    }

    // Copia "sensibile" (password, codici): Android 13+ non la mostra
    // nell'anteprima degli appunti; dopo clearAfter secondi (0 = mai) gli
    // appunti si svuotano, se contengono ancora quel testo o se non si possono
    // leggere (app in secondo piano su Android 10+).
    private static final Handler CLIP = new Handler(Looper.getMainLooper());
    private static Runnable clipClear = null;

    @PluginMethod
    public void copySecret(PluginCall call) {
        String text = call.getString("text", "");
        int after = call.getInt("clearAfter", 0);
        Activity a = getActivity();
        if (a == null) { call.reject("no activity"); return; }
        a.runOnUiThread(() -> {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                android.content.ClipData clip = android.content.ClipData.newPlainText("Memento", text);
                android.os.PersistableBundle extras = new android.os.PersistableBundle();
                extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
                clip.getDescription().setExtras(extras);
                cm.setPrimaryClip(clip);
                if (clipClear != null) CLIP.removeCallbacks(clipClear);
                clipClear = null;
                if (after > 0) {
                    final Context app = a.getApplicationContext();
                    clipClear = () -> {
                        try {
                            android.content.ClipboardManager c2 = (android.content.ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE);
                            android.content.ClipData now = c2.getPrimaryClip();
                            boolean ours = now == null || now.getItemCount() == 0
                                || (now.getItemAt(0).getText() != null && text.contentEquals(now.getItemAt(0).getText()));
                            if (!ours) return;
                            if (android.os.Build.VERSION.SDK_INT >= 28) c2.clearPrimaryClip();
                            else c2.setPrimaryClip(android.content.ClipData.newPlainText("", ""));
                        } catch (Exception ignored) {
                            // appunti non disponibili: niente da svuotare
                        }
                    };
                    CLIP.postDelayed(clipClear, after * 1000L);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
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

    // ---------------- Chiave per lo sblocco con l'impronta ----------------
    // Ripiego per i telefoni su cui il plugin dell'impronta non salva o non
    // rilegge la chiave (Honor): chiave AES del portachiavi di Android nella
    // configurazione piu' compatibile (niente StrongBox, niente "solo a
    // telefono sbloccato", niente legame con l'impronta, che l'app chiede a
    // parte prima di leggere). Il valore cifrato sta nelle preferenze dell'app.
    private static final String BIO_ALIAS = "memento-bio-key";
    private static final String BIO_PREFS = "memento-bio-key";

    private SecretKey bioKey(boolean nuova) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (nuova) ks.deleteEntry(BIO_ALIAS);
        if (ks.containsAlias(BIO_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(BIO_ALIAS, null)).getSecretKey();
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(BIO_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private static String bioErr(Exception e) {
        return e.getClass().getSimpleName() + (e.getMessage() != null ? ": " + e.getMessage() : "");
    }

    @PluginMethod
    public void bioKeySave(PluginCall call) {
        String value = call.getString("value", "");
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, bioKey(true));
            byte[] iv = c.getIV();
            byte[] ct = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] all = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, all, 0, iv.length);
            System.arraycopy(ct, 0, all, iv.length, ct.length);
            getContext().getSharedPreferences(BIO_PREFS, Context.MODE_PRIVATE).edit()
                    .putString("v", Base64.encodeToString(all, Base64.NO_WRAP))
                    .putInt("iv", iv.length)
                    .commit();
            call.resolve();
        } catch (Exception e) {
            call.reject(bioErr(e));
        }
    }

    @PluginMethod
    public void bioKeyLoad(PluginCall call) {
        try {
            SharedPreferences sp = getContext().getSharedPreferences(BIO_PREFS, Context.MODE_PRIVATE);
            String v = sp.getString("v", null);
            if (v == null) { call.reject("nessuna chiave salvata"); return; }
            byte[] all = Base64.decode(v, Base64.NO_WRAP);
            int ivLen = sp.getInt("iv", 12);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, bioKey(false), new GCMParameterSpec(128, all, 0, ivLen));
            byte[] pt = c.doFinal(all, ivLen, all.length - ivLen);
            JSObject r = new JSObject();
            r.put("value", new String(pt, StandardCharsets.UTF_8));
            call.resolve(r);
        } catch (Exception e) {
            call.reject(bioErr(e));
        }
    }

    @PluginMethod
    public void bioKeyDelete(PluginCall call) {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            ks.deleteEntry(BIO_ALIAS);
        } catch (Exception ignored) { /* gia' assente */ }
        getContext().getSharedPreferences(BIO_PREFS, Context.MODE_PRIVATE).edit().clear().commit();
        call.resolve();
    }
}

package io.github.katergaris.memento;

import androidx.annotation.NonNull;

import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ConsumeParams;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Mance con Google Play Billing (solo nella versione del Play Store, branch play).
 * Prodotti "a consumo", si possono ripetere: gli ID si creano in Play Console
 * (Monetizza → Prodotti in-app) con gli stessi nomi. Ogni acquisto viene
 * consumato (confermato a Google): senza conferma entro 3 giorni Google lo rimborsa.
 * Esiti all'app con l'evento "donazione": grazie, attesa, annullata, errore, non_disponibile.
 */
@CapacitorPlugin(name = "Donazioni")
public class DonazioniPlugin extends Plugin {
    static final String[] PRODOTTI = { "mancia_piccola", "mancia_grande" };

    private BillingClient bc;
    private final Map<String, ProductDetails> dettagli = new HashMap<>();
    private final List<Runnable> inAttesa = new ArrayList<>();
    private final List<Runnable> senzaPlay = new ArrayList<>();
    private boolean connetto;

    private void avvisa(String e, String id) {
        JSObject o = new JSObject();
        o.put("esito", e);
        if (id != null) o.put("id", id);
        notifyListeners("donazione", o, true);
    }

    /** Esegue ok quando Play risponde, altrimenti ko (Play assente o non configurato). */
    private void connesso(Runnable ok, Runnable ko) {
        if (bc != null && bc.isReady()) { ok.run(); return; }
        inAttesa.add(ok);
        senzaPlay.add(ko);
        if (connetto) return;
        connetto = true;
        if (bc == null) {
            bc = BillingClient.newBuilder(getContext())
                    .setListener((res, acquisti) -> {
                        if (res.getResponseCode() == BillingClient.BillingResponseCode.OK && acquisti != null) {
                            for (Purchase p : acquisti) gestisci(p);
                        } else if (res.getResponseCode() == BillingClient.BillingResponseCode.USER_CANCELED) {
                            avvisa("annullata", null);
                        } else {
                            avvisa("errore", null);
                        }
                    })
                    .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                    .build();
        }
        bc.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(@NonNull BillingResult r) {
                connetto = false;
                List<Runnable> si = new ArrayList<>(inAttesa);
                List<Runnable> no = new ArrayList<>(senzaPlay);
                inAttesa.clear();
                senzaPlay.clear();
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    for (Runnable x : si) x.run();
                    recupera();
                } else {
                    for (Runnable x : no) x.run();
                }
            }
            @Override public void onBillingServiceDisconnected() { connetto = false; }
        });
    }

    /** Un acquisto pagato si consuma; uno "in attesa" (es. contanti in negozio) si conferma più avanti. */
    private void gestisci(Purchase p) {
        String id = p.getProducts().isEmpty() ? null : p.getProducts().get(0);
        if (p.getPurchaseState() == Purchase.PurchaseState.PENDING) { avvisa("attesa", id); return; }
        if (p.getPurchaseState() != Purchase.PurchaseState.PURCHASED) return;
        bc.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(p.getPurchaseToken()).build(), (r, token) -> {
            if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) avvisa("grazie", id);
        });
    }

    /** Acquisti completati mentre l'app era chiusa (o pagamenti in attesa diventati validi). */
    private void recupera() {
        bc.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (r, l) -> {
            if (r.getResponseCode() == BillingClient.BillingResponseCode.OK && l != null) for (Purchase p : l) gestisci(p);
        });
    }

    /** Prezzi in valuta locale, letti da Play: { prodotti: [{ id, titolo, prezzo }] }. */
    @PluginMethod
    public void prodotti(PluginCall call) {
        connesso(() -> {
            List<QueryProductDetailsParams.Product> l = new ArrayList<>();
            for (String id : PRODOTTI) {
                l.add(QueryProductDetailsParams.Product.newBuilder().setProductId(id).setProductType(BillingClient.ProductType.INAPP).build());
            }
            bc.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(l).build(), (r, ris) -> {
                JSArray a = new JSArray();
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK && ris != null) {
                    for (ProductDetails pd : ris.getProductDetailsList()) {
                        dettagli.put(pd.getProductId(), pd);
                        JSObject o = new JSObject();
                        o.put("id", pd.getProductId());
                        o.put("titolo", pd.getName());
                        ProductDetails.OneTimePurchaseOfferDetails of = pd.getOneTimePurchaseOfferDetails();
                        o.put("prezzo", of != null ? of.getFormattedPrice() : "");
                        a.put(o);
                    }
                }
                JSObject out = new JSObject();
                out.put("prodotti", a);
                call.resolve(out);
            });
        }, () -> call.reject("non_disponibile"));
    }

    @PluginMethod
    public void compra(PluginCall call) {
        String id = call.getString("id", "");
        connesso(() -> {
            ProductDetails pd = dettagli.get(id);
            if (pd == null || getActivity() == null) { call.reject("prodotto"); return; }
            BillingFlowParams fp = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Collections.singletonList(
                            BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(pd).build()))
                    .build();
            getActivity().runOnUiThread(() -> {
                BillingResult r = bc.launchBillingFlow(getActivity(), fp);
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) call.resolve();
                else call.reject("avvio");
            });
        }, () -> call.reject("non_disponibile"));
    }
}

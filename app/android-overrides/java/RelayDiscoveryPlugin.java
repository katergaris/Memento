package io.github.katergaris.memento;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

// Ricerca del Connettore Memento sul Wi-Fi: manda "MEMENTO-RELAY?" in
// broadcast sulla porta UDP del connettore e raccoglie le risposte
// ({kind, name, hubId, port}) per qualche secondo.
@CapacitorPlugin(name = "RelayDiscovery")
public class RelayDiscoveryPlugin extends Plugin {

    @PluginMethod
    public void find(PluginCall call) {
        final int timeout = call.getInt("timeout", 2500);
        final int port = call.getInt("port", 47601);
        new Thread(() -> {
            JSArray found = new JSArray();
            Set<String> seen = new HashSet<>();
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                byte[] ask = "MEMENTO-RELAY?".getBytes(StandardCharsets.UTF_8);
                Set<InetAddress> targets = new HashSet<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InterfaceAddress a : ni.getInterfaceAddresses()) {
                        if (a.getBroadcast() != null) targets.add(a.getBroadcast());
                    }
                }
                for (InetAddress t : targets) {
                    try { socket.send(new DatagramPacket(ask, ask.length, t, port)); } catch (Exception ignored) { }
                }
                long until = System.currentTimeMillis() + timeout;
                byte[] buf = new byte[2048];
                while (System.currentTimeMillis() < until) {
                    socket.setSoTimeout((int) Math.max(1, until - System.currentTimeMillis()));
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    try { socket.receive(p); } catch (SocketTimeoutException e) { break; }
                    try {
                        JSONObject o = new JSONObject(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
                        if (!"memento-relay".equals(o.optString("kind"))) continue;
                        String addr = p.getAddress().getHostAddress();
                        if (!seen.add(addr + ":" + o.optInt("port"))) continue;
                        JSObject r = new JSObject();
                        r.put("address", addr);
                        r.put("port", o.optInt("port", 47600));
                        r.put("name", o.optString("name", "PC"));
                        r.put("hubId", o.optString("hubId", ""));
                        found.put(r);
                    } catch (Exception ignored) { }
                }
            } catch (Exception e) {
                call.reject("ricerca non riuscita: " + e.getMessage());
                return;
            }
            JSObject res = new JSObject();
            res.put("found", found);
            call.resolve(res);
        }).start();
    }
}

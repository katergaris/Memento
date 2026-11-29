const test = require('node:test');
const assert = require('node:assert');
const net = require('./net');
const updater = require('./update');

test('UPnP: servizio WAN dalla descrizione del router', () => {
  const xml = `<?xml version="1.0"?><root><URLBase>http://192.168.1.1:5000/</URLBase><device><serviceList>
    <service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3f</controlURL></service>
    <service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service>
  </serviceList></device></root>`;
  assert.deepStrictEqual(net.parseDescription(xml, 'http://192.168.1.1:5000/rootDesc.xml'), { type: 'urn:schemas-upnp-org:service:WANIPConnection:1', url: 'http://192.168.1.1:5000/ctl/IPConn' });
  const ppp = '<root><service><serviceType>urn:schemas-upnp-org:service:WANPPPConnection:1</serviceType><controlURL>upnp/control/ppp</controlURL></service></root>';
  assert.strictEqual(net.parseDescription(ppp, 'http://10.0.0.1:49000/igd.xml').url, 'http://10.0.0.1:49000/upnp/control/ppp');
  assert.strictEqual(net.parseDescription('<root></root>', 'http://x/'), null);
});

test('CGNAT e indirizzi privati', () => {
  assert.strictEqual(net.isPrivateIp('100.72.1.2'), true);
  assert.strictEqual(net.isPrivateIp('192.168.0.10'), true);
  assert.strictEqual(net.isPrivateIp('172.20.0.1'), true);
  assert.strictEqual(net.isPrivateIp('93.40.1.2'), false);
  assert.strictEqual(net.cgnatVerdict('100.64.3.4', '93.40.1.2'), true);
  assert.strictEqual(net.cgnatVerdict('93.40.1.2', '93.40.1.2'), false);
  assert.strictEqual(net.cgnatVerdict('93.40.1.2', '93.40.9.9'), true);
  assert.strictEqual(net.cgnatVerdict(null, '93.40.1.2'), null);
  assert.strictEqual(net.cleanDomain('https://Casa-A.duckdns.org/'), 'casa-a');
});

test('aggiornamenti: solo release del connettore con installatore, piu\' recenti', () => {
  const rel = (tag, exe = true, draft = false) => ({ tag_name: tag, draft, body: '', assets: exe ? [{ name: 'Memento-Connettore-Setup.exe', browser_download_url: `https://github.com/katergaris/Memento/releases/download/${tag}/x.exe`, size: 1 }] : [] });
  const list = [rel('app-v0.16.0'), rel('connettore-v0.2.0'), rel('connettore-v0.10.0', false), rel('connettore-v0.3.1'), rel('connettore-v0.9.0', true, true)];
  assert.strictEqual(updater.pickRelease(list, '0.2.0').version, '0.3.1');
  assert.strictEqual(updater.pickRelease(list, '0.3.1'), null);
  assert.ok(updater.newer('0.10.0', '0.9.9'));
  assert.ok(!updater.newer('0.2.0', '0.2.0'));
});

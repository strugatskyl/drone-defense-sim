// link.js — keeps two phones looking at the same game.
// There is no server of our own. Each phone opens a WebSocket to free public message relays
// (MQTT brokers) and, after every change, sends the whole game state to a topic named after
// the game code. Everyone on that topic receives it. The relay also keeps the last state, so a
// phone that reconnects catches up at once. Several relays are used side by side in case one is down.
// Some networks (schools, guest Wi-Fi) block WebSockets. For those there is a second, slower road
// that needs only ordinary web requests: ntfy.sh, a public notification service. It is used when
// this phone, or a phone it is playing with, cannot reach any of the MQTT relays.
// Nothing here knows the rules of any game: it only carries small JSON messages.
(function (root) {
  'use strict';

  const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io/mqtt'];
  const TOPIC = 'cle-boardgames/v1/';
  const HTTP_RELAY = 'https://ntfy.sh/';
  const HTTP_TOPIC = 'cle-boardgames-v1-';
  const enc = new TextEncoder(), dec = new TextDecoder();

  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  // MQTT text field: two length bytes, then the text.
  function text(s) {
    const b = enc.encode(s);
    return join([[b.length >> 8, b.length & 255], b]);
  }
  // MQTT packet: type byte, body length in 7-bit groups, body.
  function packet(type, body) {
    const len = [];
    let n = body.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
    return join([[type], len, body]);
  }

  // One connection to one relay: connect, subscribe, publish, keep alive, reconnect.
  function Relay(url, onMessage, onChange) {
    let ws = null, open = false, stopped = false, tries = 0, nextId = 1;
    let retryTimer = null, pingTimer = null, lastHeard = 0, buf = new Uint8Array(0);
    const topics = new Set();
    const clientId = 'cb' + Math.random().toString(36).slice(2, 14);

    function connect() {
      if (stopped || ws) return;
      let sock;
      try { sock = new WebSocket(url, 'mqtt'); } catch (e) { retry(); return; }
      ws = sock;
      sock.binaryType = 'arraybuffer';
      buf = new Uint8Array(0);
      // CONNECT: protocol "MQTT" level 4, clean session, keep-alive 60 s, our random client id.
      sock.onopen = () => { if (sock === ws) sock.send(packet(0x10, join([text('MQTT'), [4, 2, 0, 60], text(clientId)]))); };
      sock.onmessage = ev => { if (sock === ws) feed(new Uint8Array(ev.data)); };
      sock.onclose = sock.onerror = () => { if (sock === ws) drop(); };
    }

    function drop() {
      const was = open;
      open = false;
      clearInterval(pingTimer);
      const sock = ws;
      ws = null;
      if (sock) { sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null; try { sock.close(); } catch (e) { /* already closed */ } }
      if (was) onChange();
      retry();
    }

    function retry() {
      if (stopped) return;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, Math.min(1000 * Math.pow(2, tries++), 10000) + Math.random() * 500);
    }

    // Incoming bytes may hold several packets or part of one.
    function feed(chunk) {
      lastHeard = Date.now();
      buf = buf.length ? join([buf, chunk]) : chunk;
      for (;;) {
        if (buf.length < 2) return;
        let len = 0, mult = 1, at = 1, done = false;
        while (at < buf.length && at < 5) {
          const d = buf[at++];
          len += (d & 127) * mult; mult *= 128;
          if (!(d & 128)) { done = true; break; }
        }
        if (!done) { if (at >= 5) drop(); return; }
        if (buf.length < at + len) return;
        const sock = ws;
        handle(buf[0], buf.subarray(at, at + len));
        if (ws !== sock) return;              // the packet made us drop the connection
        buf = buf.slice(at + len);
      }
    }

    function handle(head, body) {
      const type = head >> 4;
      if (type === 2) {                       // CONNACK
        if (body[1] !== 0) { drop(); return; }
        open = true; tries = 0;
        for (const t of topics) sendSub(t);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (!open) return;
          if (Date.now() - lastHeard > 75000) { drop(); return; }   // relay went silent
          try { ws.send(new Uint8Array([0xC0, 0])); } catch (e) { drop(); }
        }, 25000);
        onChange();
      } else if (type === 3) {                // PUBLISH
        const qos = (head >> 1) & 3, tl = (body[0] << 8) | body[1];
        const topic = dec.decode(body.subarray(2, 2 + tl));
        onMessage(topic, dec.decode(body.subarray(2 + tl + (qos ? 2 : 0))));
      }                                       // SUBACK, PINGRESP: nothing to do
    }

    function sendSub(t) {
      const id = nextId = (nextId % 65000) + 1;
      try { ws.send(packet(0x82, join([[id >> 8, id & 255], text(t), [0]]))); } catch (e) { drop(); }
    }

    return {
      start: connect,
      isOpen: () => open,
      subscribe(t) { if (!topics.has(t)) { topics.add(t); if (open) sendSub(t); } },
      unsubscribe(t) {
        if (!topics.delete(t) || !open) return;
        const id = nextId = (nextId % 65000) + 1;
        try { ws.send(packet(0xA2, join([[id >> 8, id & 255], text(t)]))); } catch (e) { drop(); }
      },
      publish(t, msg, retain) {
        if (!open) return false;
        try { ws.send(packet(retain ? 0x31 : 0x30, join([text(t), enc.encode(msg)]))); return true; } catch (e) { drop(); return false; }
      },
      // Called when the phone wakes up: reconnect now instead of waiting for the retry timer.
      wake() {
        if (stopped) return;
        if (!ws) { clearTimeout(retryTimer); tries = 0; connect(); }
        else if (open && Date.now() - lastHeard > 40000) drop();
      },
      stop() { stopped = true; clearTimeout(retryTimer); clearInterval(pingTimer); if (ws) { try { ws.close(); } catch (e) { /* ignore */ } } ws = null; open = false; },
    };
  }

  // The slow road: sending is a web POST, listening is a stream of server-sent events.
  // The service keeps recent messages, so "?since=latest" hands a newcomer the last game state.
  function HttpRelay(base, onMessage, onChange) {
    let code = null, streams = [], open = false, reachable = false, stopped = false, timer = null;
    const topic = kind => HTTP_TOPIC + code + '-' + kind;
    const set = v => { if (open !== v) { open = v; onChange(); } };

    function listen(kind, since) {
      const es = new EventSource(base + topic(kind) + '/sse' + since);
      es.onmessage = ev => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m && m.event === 'message' && typeof m.message === 'string') onMessage(kind, m.message);
      };
      return es;
    }
    function shut() { clearTimeout(timer); streams.forEach(es => es.close()); streams = []; }
    function connect() {
      shut();
      if (stopped || !code || typeof EventSource === 'undefined') { set(false); return; }
      try { streams = [listen('s', '?since=latest'), listen('h', '')]; } catch (e) { shut(); set(false); retry(); return; }
      const s = streams[0];
      s.onopen = () => { reachable = true; set(true); };
      s.onerror = () => {
        set(false);
        if (s.readyState === 2) retry();        // the browser gave up; otherwise it reconnects by itself
      };
    }
    function retry() { clearTimeout(timer); if (!stopped) timer = setTimeout(connect, 8000); }
    // Before any game is open, just find out whether the service can be reached at all.
    function probe() {
      if (stopped || reachable || typeof fetch === 'undefined') return;
      try { fetch(base + 'v1/health', { mode: 'no-cors', cache: 'no-store' }).then(() => { reachable = true; onChange(); }, () => {}); } catch (e) { /* no fetch here */ }
    }

    return {
      start: probe,
      isOpen: () => (code ? open : reachable),
      open(newCode) { code = newCode; if (code) connect(); else { shut(); open = false; } },
      publish(kind, msg) {
        if (!code || enc.encode(msg).length > 3800) return false;     // the service takes short messages only
        const url = base + topic(kind), packed = encodeURIComponent(msg);
        // A message can be sent two ways: inside a web address (works even where uploads are blocked,
        // but only while it is short) or as an upload. Try the first, fall back to the second.
        const inAddress = () => fetch(url + '/publish?message=' + packed, { cache: 'no-store' });
        const upload = () => fetch(url, { method: 'POST', body: msg });
        const check = r => { if (!r.ok) throw new Error('refused'); };
        try {
          if (packed.length < 6000) inAddress().then(check).catch(() => upload()).catch(() => {});
          else upload().catch(() => {});
          return true;
        } catch (e) { return false; }
      },
      wake() {
        if (stopped) return;
        if (!code) probe();
        else if (!streams.length || streams[0].readyState === 2) connect();
      },
      stop() { stopped = true; shut(); open = false; },
    };
  }

  // The link the game uses. handlers: status(online), state(object), hello(object).
  // "wide" on a send means: some phone in this game is on the slow road, so use that road too.
  function create(handlers, relayUrls, httpBase) {
    let code = null;
    const relays = (relayUrls || RELAYS).map(u => Relay(u, onMqtt, onChange));
    const http = httpBase === null ? null : HttpRelay(httpBase || HTTP_RELAY, deliver, onChange);
    const fast = () => relays.some(r => r.isOpen());
    const online = () => fast() || !!(http && http.isOpen());

    function onChange() { handlers.status(online()); }
    function onMqtt(topic, msg) { if (code && topic.startsWith(TOPIC + code + '/')) deliver(topic.slice(-1), msg); }
    function deliver(kind, msg) {
      let data;
      try { data = JSON.parse(msg); } catch (e) { return; }
      if (!data || typeof data !== 'object') return;
      if (kind === 's') handlers.state(data);
      else if (kind === 'h') handlers.hello(data);
    }
    function send(kind, obj, retain, slowToo) {
      const msg = JSON.stringify(obj);
      const a = relays.map(r => r.publish(TOPIC + code + '/' + kind, msg, retain)).some(Boolean);
      const b = http && slowToo ? http.publish(kind, msg) : false;
      return a || b;
    }

    return {
      start() { relays.forEach(r => r.start()); if (http) http.start(); },
      online,
      slowOnly: () => !fast(),                 // no MQTT relay reachable: only the slow road works
      count: () => relays.filter(r => r.isOpen()).length + (http && http.isOpen() ? 1 : 0),
      total: relays.length + (http ? 1 : 0),
      open(newCode) {
        if (code === newCode) return;
        if (code) relays.forEach(r => r.unsubscribe(TOPIC + code + '/+'));
        code = newCode;
        if (code) relays.forEach(r => r.subscribe(TOPIC + code + '/+'));
        if (http) http.open(code);
      },
      sendState: (obj, wide) => (code ? send('s', obj, true, wide || !fast()) : false),
      // A "beat" is the regular still-here signal. It never goes by the slow road, which has a daily message limit.
      sendHello: (obj, wide, beat) => (code ? send('h', obj, false, !beat && (wide || !fast())) : false),
      wake() { relays.forEach(r => r.wake()); if (http) http.wake(); },
      stop() { relays.forEach(r => r.stop()); if (http) http.stop(); },
    };
  }

  root.GameLink = { create, RELAYS, HTTP_RELAY };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GameLink;
})(typeof globalThis !== 'undefined' ? globalThis : this);

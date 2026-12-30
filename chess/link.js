// link.js — keeps two phones looking at the same game.
// There is no server of our own. Each phone opens a WebSocket to free public message relays
// (MQTT brokers) and, after every change, sends the whole game state to a topic named after
// the game code. Everyone on that topic receives it. The relay also keeps the last state, so a
// phone that reconnects catches up at once. Several relays are used side by side in case one is down.
// Nothing here knows the rules of any game: it only carries small JSON messages.
(function (root) {
  'use strict';

  const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io/mqtt'];
  const TOPIC = 'cle-boardgames/v1/';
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

  // The link the game uses. handlers: status(online), state(object), hello(object).
  function create(handlers, relayUrls) {
    let code = null, wasOnline = false;
    const relays = (relayUrls || RELAYS).map(u => Relay(u, onMessage, onChange));

    function onChange() {
      const now = relays.some(r => r.isOpen());
      if (now !== wasOnline) { wasOnline = now; handlers.status(now); }
      else if (now) handlers.status(now);   // a second relay came up: say hello on it too
    }
    function onMessage(topic, msg) {
      if (!code || !topic.startsWith(TOPIC + code + '/')) return;
      let data;
      try { data = JSON.parse(msg); } catch (e) { return; }
      if (!data || typeof data !== 'object') return;
      const kind = topic.slice(-1);
      if (kind === 's') handlers.state(data);
      else if (kind === 'h') handlers.hello(data);
    }
    const send = (kind, obj, retain) => relays.map(r => r.publish(TOPIC + code + '/' + kind, JSON.stringify(obj), retain)).some(Boolean);

    return {
      start() { relays.forEach(r => r.start()); },
      online: () => relays.some(r => r.isOpen()),
      count: () => relays.filter(r => r.isOpen()).length,
      total: relays.length,
      open(newCode) {
        if (code === newCode) return;
        if (code) relays.forEach(r => r.unsubscribe(TOPIC + code + '/+'));
        code = newCode;
        if (code) relays.forEach(r => r.subscribe(TOPIC + code + '/+'));
      },
      sendState: obj => (code ? send('s', obj, true) : false),
      sendHello: obj => (code ? send('h', obj, false) : false),
      wake() { relays.forEach(r => r.wake()); },
      stop() { relays.forEach(r => r.stop()); },
    };
  }

  root.GameLink = { create, RELAYS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GameLink;
})(typeof globalThis !== 'undefined' ? globalThis : this);

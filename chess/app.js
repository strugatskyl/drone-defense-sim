// app.js — the screen: the games list, the board, taps, and staying in step with the other phone.
// The rules live in chess-rules.js and checkers-rules.js; the connection lives in link.js.
//
// One game is one small document ("doc"): which game, who sits where, the list of moves so far.
// The board is always rebuilt by replaying that list, so both phones only ever exchange the doc.
(function () {
  'use strict';

  const WEB_URL = 'https://strugatskyl.github.io/drone-defense-sim/chess/';
  const GAMES = { chess: ChessRules, checkers: CheckersRules };
  const COLOR = { w: 'White', b: 'Black' };
  const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king', man: 'man', king: 'king' };
  const RULES_HINT = {
    ru: 'Men also capture backwards. A king slides any distance along a diagonal.',
    us: 'Men capture forwards only. A king moves one square at a time.',
  };
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CODE_RE = /^[A-HJ-NP-Z2-9]{5}$/;
  const MOVE_RE = /^([a-h][1-8]){2,13}[qrbn]?$/;
  const BASE_TITLE = document.title;
  const $ = id => document.getElementById(id);
  const other = c => (c === 'w' ? 'b' : 'w');
  const sideOfPly = i => (i % 2 ? 'b' : 'w');
  const FILES = 'abcdefgh';

  // ---------- storage (a browser may refuse it; the game still runs without) ----------
  // Adding ?p=name to the address gives a separate set of saved data, so two tabs of one browser
  // can act as two different phones (handy for trying the game out alone).
  const NS = 'cb' + ((/[?&]p=([a-z0-9]{1,8})(&|$)/i.exec(location.search) || [])[1] || '') + '.';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(NS + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch (e) { /* no storage here */ } },
    del(k) { try { localStorage.removeItem(NS + k); } catch (e) { /* no storage here */ } },
  };
  const randomText = (n, chars) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  let ME = store.get('id', null);
  if (typeof ME !== 'string' || ME.length < 8) { ME = randomText(14, 'abcdefghijklmnopqrstuvwxyz0123456789'); store.set('id', ME); }
  const prefs = Object.assign({ name: '', game: 'chess', rules: 'ru', side: 'r', sound: true }, store.get('prefs', {}));
  const savePrefs = () => store.set('prefs', prefs);
  const tidyName = n => String(n == null ? '' : n).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);
  const myName = () => tidyName(prefs.name) || 'Player';

  // ---------- what is on screen ----------
  let mode = 'lobby';          // 'lobby' | 'room' (two phones) | 'local' (one phone)
  let roomCode = null;
  let G = null;                // the game document
  let V = null;                // what follows from it: position, legal moves, is it over
  let ui = freshUi();
  let peers = {};              // other phones in the room: id -> { t: when last heard, slow: it has only the slow connection }
  let joinedAt = 0, notFound = false, searchTimer = null, lastResend = 0, lastHello = 0, resendTimer = null;
  let netState = 'connecting'; // 'connecting' | 'online' | 'offline'
  function freshUi() { return { sel: null, promo: null, flipped: false, confirm: null, invite: false }; }

  // ---------- the game document ----------
  function freshDoc(game, rules) {
    return { app: 'cb1', code: null, game, rules: game === 'checkers' ? rules : null, seats: { w: null, b: null },
      moves: [], end: null, offer: null, round: 1, v: 1, ts: Date.now(), by: ME };
  }

  // Anything that arrives from outside is checked field by field before it is trusted.
  function clean(raw, local) {
    try {
      if (!raw || raw.app !== 'cb1') return null;
      const code = local ? null : String(raw.code || '');
      if (!local && !CODE_RE.test(code)) return null;
      const game = raw.game === 'chess' || raw.game === 'checkers' ? raw.game : null;
      if (!game) return null;
      const seat = s => (s && typeof s.id === 'string' && s.id.length >= 8 && s.id.length <= 40 ? { id: s.id, name: tidyName(s.name) || 'Player' } : null);
      const moves = typeof raw.moves === 'string' ? raw.moves.split(' ').filter(Boolean) : Array.isArray(raw.moves) ? raw.moves : null;
      if (!moves || moves.length > 800 || !moves.every(m => typeof m === 'string' && MOVE_RE.test(m))) return null;
      const side = c => c === 'w' || c === 'b';
      let end = null, offer = null;
      if (raw.end && raw.end.kind === 'draw') end = { kind: 'draw', winner: null };
      else if (raw.end && raw.end.kind === 'resign' && side(raw.end.winner)) end = { kind: 'resign', winner: raw.end.winner };
      if (raw.offer && ['draw', 'undo', 'rematch'].includes(raw.offer.kind) && side(raw.offer.by)) offer = { kind: raw.offer.kind, by: raw.offer.by };
      const whole = (x, d) => (Number.isInteger(x) && x >= 1 && x < 1e9 ? x : d);
      const seats = raw.seats || {};
      return { app: 'cb1', code, game, rules: game === 'checkers' ? (raw.rules === 'us' ? 'us' : 'ru') : null,
        seats: { w: seat(seats.w), b: seat(seats.b) }, moves: moves.slice(), end, offer,
        round: whole(raw.round, 1), v: whole(raw.v, 1), ts: Number(raw.ts) || 0, by: String(raw.by || '').slice(0, 40) };
    } catch (e) { return null; }
  }

  // Replay the moves from the starting position. Returns null if any move is not legal.
  function build(doc) {
    const R = GAMES[doc.game];
    let pos = R.start(doc.rules);
    const keys = [R.key(pos)], labels = [], steps = [];
    let st = R.status(pos, keys);
    for (const s of doc.moves) {
      if (st.over) return null;
      const m = R.find(pos, s);
      if (!m) return null;
      // Long checkers captures are written start-to-end (c3xg7) so the scoresheet stays narrow.
      labels.push(R.id === 'checkers' && m.path.length > 2 ? R.sqName(m.from) + 'x' + R.sqName(m.to) : R.label(pos, m));
      steps.push({ path: m.path, cap: R.captures(pos, m) });
      pos = R.play(pos, m);
      keys.push(R.key(pos));
      st = R.status(pos, keys);
    }
    if (!st.over && doc.end) st = { over: true, winner: doc.end.winner, reason: doc.end.kind, check: st.check };
    return { R, pos, labels, steps, st, legal: st.over ? [] : R.moves(pos) };
  }

  // Which of two copies of the same game is the later one?
  function newer(a, b) {
    if (a.v !== b.v) return a.v > b.v;
    if (a.moves.length !== b.moves.length) return a.moves.length > b.moves.length;
    if (a.ts !== b.ts) return a.ts > b.ts;
    return a.by > b.by;
  }

  const mySeat = () => (mode === 'room' && G ? (G.seats.w && G.seats.w.id === ME ? 'w' : G.seats.b && G.seats.b.id === ME ? 'b' : null) : null);
  const bothSeated = () => mode === 'local' || !!(G && G.seats.w && G.seats.b);
  const canAct = () => !!V && !V.st.over && (mode === 'local' || (bothSeated() && mySeat() === V.pos.turn));
  const present = id => !!peers[id] && Date.now() - peers[id].t < 50000;
  // "Here / away" is only known when both phones use the fast connection, which carries the still-here signal.
  const presenceKnown = id => !link.slowOnly() && !(peers[id] && peers[id].slow);
  // Note what we learn about another phone. `live` is false for a stored copy of the game,
  // which tells us how that phone connects but not whether it is here right now.
  const heard = (id, slow, live) => { const p = peers[id] || { t: 0, slow: false }; peers[id] = { t: live ? Date.now() : p.t, slow: slow === undefined ? p.slow : !!slow }; };
  // Is anyone in this game on the slow connection? Then every message must go that way too.
  const wide = () => Object.keys(peers).some(id => peers[id].slow);
  // What travels: the document with the move list packed into one string, plus who is sending it and how.
  const pushState = () => link.sendState(Object.assign({}, G, { moves: G.moves.join(' '), from: ME, slow: link.slowOnly() }), wide());
  const seatName = c => (mode === 'local' ? COLOR[c] : (G && G.seats[c] ? G.seats[c].name : COLOR[c]));
  const wins = c => (mode === 'room' && c === mySeat() ? 'You win' : seatName(c) + ' wins');

  function persist() {
    if (!G) return;
    if (mode === 'local') store.set('local', G);
    if (mode === 'room') {
      store.set('room.' + G.code, G);
      const list = store.get('rooms', []).filter(c => c !== G.code);
      list.unshift(G.code);
      list.slice(6).forEach(c => store.del('room.' + c));
      store.set('rooms', list.slice(0, 6));
    }
  }

  // Make a change to the game and tell the other phone.
  function change(fn, animate) {
    const before = G.moves.length;
    fn(G);
    G.v++; G.ts = Date.now(); G.by = ME;
    V = build(G);
    persist();
    if (mode === 'room') pushState();
    render(animate);
    return G.moves.length - before;
  }

  // ---------- the connection ----------
  const testing = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const testRelays = testing && Array.isArray(window.CB_TEST_RELAYS) ? window.CB_TEST_RELAYS : null;
  const testHttp = testing && 'CB_TEST_HTTP' in window ? window.CB_TEST_HTTP : undefined;
  const link = GameLink.create({
    status(online) {
      netState = online ? 'online' : 'offline';
      if (online && mode === 'room') { hello(); lastResend = Date.now(); resend(); }
      renderNet();
    },
    state: onState,
    hello: onHello,
  }, testRelays, testHttp);

  // `everyRoad` is used once on entering a game, so that a phone on the slow road learns we are here.
  function hello(bye, beat, everyRoad) {
    if (mode !== 'room') return;
    lastHello = Date.now();
    link.sendHello({ id: ME, v: G ? G.v : 0, bye: !!bye, slow: link.slowOnly() }, everyRoad || wide(), beat);
  }
  function resend() {
    if (!G || mode !== 'room') return;
    const wait = 1500 - (Date.now() - lastResend);
    if (wait > 0) { clearTimeout(resendTimer); resendTimer = setTimeout(resend, wait); return; }
    lastResend = Date.now();
    pushState();
  }

  function onHello(h) {
    if (mode !== 'room' || typeof h.id !== 'string' || h.id === ME || h.id.length > 40) return;
    const knew = present(h.id);
    const wasWide = wide();
    if (h.bye) delete peers[h.id]; else heard(h.id, h.slow, true);
    const theirs = Number(h.v) || 0;
    if (G && (theirs < G.v || (wide() && !wasWide))) resend();      // they are behind (or just switched to the slow road): send them the game
    else if (!h.bye && (!knew || !G || theirs > G.v) && Date.now() - lastHello > 1500) hello();   // let them know we are here
    if (knew !== present(h.id)) render();
  }

  function onState(raw) {
    if (mode !== 'room') return;
    const doc = clean(raw);
    if (!doc || doc.code !== roomCode) return;
    if (typeof raw.from === 'string' && raw.from !== ME && raw.from.length <= 40) {
      const wasWide = wide();
      heard(raw.from, raw.slow, false);
      if (G && wide() && !wasWide) resend();        // the sender is on the slow road: make sure our copy goes that way too
    }
    if (G && !newer(doc, G)) { if (newer(G, doc)) resend(); return; }
    const view = build(doc);
    if (!view) return;
    const had = G && G.round === doc.round ? G.moves.length : 0;
    const sameLine = G && G.round === doc.round && G.moves.every((m, i) => doc.moves[i] === m) && doc.moves.length >= G.moves.length;
    const grew = sameLine ? doc.moves.length - had : 0;
    const wasOver = V ? V.st.over : false;
    G = doc; V = view; notFound = false;
    if (!sameLine || grew) { ui.sel = null; ui.promo = null; }
    ui.confirm = null;
    persist();
    if (!takeSeat()) render(grew > 0);
    if (grew > 0) playSound(view.steps[view.steps.length - 1].cap.length ? 'take' : 'move');
    if (view.st.over && !wasOver) playSound('over');
  }

  // Sit down in a free seat. Returns true if it changed the game (and so redrew the screen).
  function takeSeat() {
    if (!G || mode !== 'room' || mySeat()) return false;
    const free = !G.seats.w ? 'w' : !G.seats.b ? 'b' : null;
    if (!free) return false;
    change(g => { g.seats[free] = { id: ME, name: myName() }; });
    return true;
  }

  function enterRoom(code, fresh) {
    mode = 'room'; roomCode = code; peers = {}; joinedAt = Date.now(); notFound = false; ui = freshUi();
    G = fresh || clean(store.get('room.' + code, null));
    V = G ? build(G) : null;
    if (!V) G = null;
    link.open(code);
    setHash('g-' + code);
    show('game');
    if (G) {
      const seat = mySeat();
      if (seat && G.seats[seat].name !== myName()) change(g => { g.seats[seat].name = myName(); });
      else { persist(); if (fresh) pushState(); else { lastResend = Date.now(); resend(); } if (!takeSeat()) render(); }
    } else render();
    hello(false, false, true);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { if (mode === 'room' && roomCode === code && !G) { notFound = true; render(); } }, 9000);
    setTimeout(() => { if (mode === 'room' && roomCode === code && G && !mySeat()) render(); }, 5600);   // lets a watcher see the "Play as" buttons
  }

  function createRoom() {
    const doc = freshDoc(prefs.game, prefs.rules);
    doc.code = randomText(5, CODE_CHARS);
    const side = prefs.side === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : prefs.side;
    doc.seats[side] = { id: ME, name: myName() };
    enterRoom(doc.code, doc);
  }

  function startLocal(fresh) {
    mode = 'local'; roomCode = null; ui = freshUi();
    G = fresh ? null : clean(store.get('local', null), true);
    V = G ? build(G) : null;
    if (!V) { G = freshDoc(prefs.game, prefs.rules); V = build(G); }
    persist();
    setHash('');
    show('game');
    render();
  }

  function leave() {
    if (mode === 'room') { hello(true); link.open(null); }
    clearTimeout(searchTimer);
    mode = 'lobby'; roomCode = null; G = null; V = null; ui = freshUi();
    setHash('');
    document.title = BASE_TITLE;
    show('lobby');
    renderLobby();
  }

  // ---------- things players do ----------
  function commit(m) {
    const s = V.R.str(m), took = V.R.captures(V.pos, m).length > 0;
    ui.sel = null; ui.promo = null; ui.confirm = null;
    change(g => { g.moves.push(s); g.offer = null; }, true);
    playSound(took ? 'take' : 'move');
    if (V.st.over) playSound('over');
  }

  function tapSquare(sq) {
    if (!canAct() || ui.promo) return;
    const legal = V.legal;
    if (ui.sel) {
      const path = ui.sel.path, n = path.length;
      const next = legal.filter(m => path.every((s, i) => m.path[i] === s) && m.path[n] === sq);
      if (next.length) {
        const done = next.filter(m => m.path.length === n + 1);
        if (done.length === 1 && next.length === 1) return commit(done[0]);
        if (done.length > 1) { ui.promo = done; return render(); }
        ui.sel = { path: path.concat(sq) };     // a capture that goes on: wait for the next square
        return render();
      }
    }
    ui.sel = legal.some(m => m.from === sq) ? { path: [sq] } : null;
    render();
  }

  function offer(kind) { ui.confirm = null; change(g => { g.offer = { kind, by: mySeat() }; }); }
  function answer(yes) {
    const o = G.offer;
    if (!o) return;
    change(g => {
      g.offer = null;
      if (!yes) return;
      if (o.kind === 'draw') g.end = { kind: 'draw', winner: null };
      if (o.kind === 'undo') {
        let i = g.moves.length - 1;
        while (i >= 0 && sideOfPly(i) !== o.by) i--;
        if (i >= 0) g.moves.length = i;
      }
      if (o.kind === 'rematch') startNextRound(g);
    });
  }
  function startNextRound(g) {
    const w = g.seats.w; g.seats.w = g.seats.b; g.seats.b = w;   // swap colours
    g.moves = []; g.end = null; g.offer = null; g.round++;
    ui.sel = null; ui.promo = null; ui.flipped = false;
  }
  function resign() {
    const loser = mode === 'local' ? V.pos.turn : mySeat();
    ui.confirm = null;
    change(g => { g.end = { kind: 'resign', winner: other(loser) }; g.offer = null; });
    playSound('over');
  }
  // On one phone there is nobody to ask: the buttons act at once.
  function localUndo() { ui.sel = null; ui.promo = null; change(g => { g.moves.pop(); g.end = null; }); }
  function localDraw() { ui.confirm = null; change(g => { g.end = { kind: 'draw', winner: null }; }); }
  function localAgain() { change(g => { g.moves = []; g.end = null; g.round++; ui.sel = null; }); }
  function takeOver(c) { change(g => { g.seats[c] = { id: ME, name: myName() }; }); }

  // ---------- drawing ----------
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const pieceSvg = (c, t) => `<svg class="pc ${c}" viewBox="0 0 100 100" aria-hidden="true"><use href="#pc-${t}"/></svg>`;
  const button = (text, fn, quiet) => { const b = el('button', 'btn' + (quiet ? ' quiet' : ''), text); b.type = 'button'; b.addEventListener('click', fn); return b; };

  function show(id) { $('lobby').hidden = id !== 'lobby'; $('game').hidden = id !== 'game'; window.scrollTo(0, 0); }
  function setHash(h) { if (location.hash.replace(/^#/, '') !== h) { try { location.hash = h; } catch (e) { /* ignore */ } } }

  const cells = [];
  function makeBoard() {
    const board = $('board');
    for (let k = 0; k < 64; k++) { const b = el('button', 'sq'); b.type = 'button'; board.appendChild(b); cells.push(b); }
    board.addEventListener('click', e => { const b = e.target.closest('.sq'); if (b) tapSquare(+b.dataset.sq); });
  }
  const flipped = () => (mode === 'room' && mySeat() === 'b') !== ui.flipped;
  const sqAt = k => (flipped() ? (k >> 3) * 8 + (7 - (k & 7)) : (7 - (k >> 3)) * 8 + (k & 7));
  const cellOf = sq => cells.findIndex((c, k) => sqAt(k) === sq);

  function renderBoard(animate) {
    const R = V.R, n = ui.sel ? ui.sel.path.length : 0, act = canAct();
    const cands = ui.sel ? V.legal.filter(m => ui.sel.path.every((s, i) => m.path[i] === s)) : [];
    const targets = new Map();
    for (const m of cands) if (m.path.length > n) targets.set(m.path[n], !!R.piece(V.pos, m.path[n]));   // true = a piece stands there and will be taken
    // In the middle of a multi-capture the piece is shown where it has got to so far.
    const mid = n > 1 && cands.length ? { from: ui.sel.path[0], at: ui.sel.path[n - 1], gone: (cands[0].cap || []).slice(0, n - 1) } : null;
    const last = V.steps[V.steps.length - 1];
    const checkSq = V.st.check && R.kingSq ? R.kingSq(V.pos.b, V.pos.turn) : -1;
    const forced = act && !ui.sel && R.id === 'checkers' && V.legal.length && V.legal[0].cap.length ? new Set(V.legal.map(m => m.from)) : null;
    for (let k = 0; k < 64; k++) {
      const s = sqAt(k), b = cells[k], f = s & 7, r = s >> 3;
      let pc = R.piece(V.pos, s);
      if (mid) { if (s === mid.from) pc = null; if (s === mid.at) pc = R.piece(V.pos, mid.from); }
      let cls = 'sq' + ((f + r) % 2 ? '' : ' d');
      if (last && (s === last.path[0] || s === last.path[last.path.length - 1])) cls += ' last';
      if (ui.sel && s === ui.sel.path[n - 1]) cls += ' sel';
      if (targets.has(s)) cls += targets.get(s) ? ' tgt cap' : ' tgt';
      if (s === checkSq) cls += ' chk';
      if (mid && mid.gone.includes(s)) cls += ' gone';
      if (forced && forced.has(s)) cls += ' can';
      const sig = (pc ? pc.c + pc.t : '') + '|' + (k >= 56 ? FILES[f] : '') + '|' + (k % 8 === 0 ? r + 1 : '');
      if (b._sig !== sig) {
        b._sig = sig;
        b.innerHTML = (pc ? pieceSvg(pc.c, pc.t) : '') + (k >= 56 ? `<span class="co f">${FILES[f]}</span>` : '') + (k % 8 === 0 ? `<span class="co r">${r + 1}</span>` : '');
      }
      b.className = cls;
      b.dataset.sq = s;
      b.setAttribute('aria-label', FILES[f] + (r + 1) + (pc ? ', ' + COLOR[pc.c] + ' ' + PIECE[pc.t] : '') + (targets.has(s) ? ', can move here' : ''));
    }
    if (animate && last) slide(last.path[0], last.path[last.path.length - 1]);
  }

  // Slide the piece that just moved from its old square to the new one.
  function slide(from, to) {
    const a = cellOf(from), b = cellOf(to), pc = cells[b] && cells[b].querySelector('.pc');
    if (!pc || a < 0) return;
    const dx = (a & 7) - (b & 7), dy = (a >> 3) - (b >> 3);
    pc.classList.remove('move');
    pc.style.transform = `translate(${dx * 100 / 0.92}%, ${dy * 100 / 0.92}%)`;
    cells[b].style.zIndex = 3;
    pc.getBoundingClientRect();
    pc.classList.add('move');
    pc.style.transform = '';
    setTimeout(() => { cells[b].style.zIndex = ''; pc.classList.remove('move'); }, 260);
  }

  // What each side has captured, worked out from what is missing on the board.
  function captured(color) {
    const R = V.R, them = other(color), box = el('span', 'got');
    const count = {};
    for (let s = 0; s < 64; s++) { const p = R.piece(V.pos, s); if (p) count[p.c + p.t] = (count[p.c + p.t] || 0) + 1; }
    const n = (c, t) => count[c + t] || 0;
    if (R.id === 'checkers') {
      const lost = 12 - n(them, 'man') - n(them, 'king');
      if (lost > 0) { box.innerHTML = pieceSvg(them, 'man'); box.appendChild(el('b', '', '×' + lost)); }
      return box;
    }
    const full = { q: 1, r: 2, b: 2, n: 2, p: 8 }, worth = { q: 9, r: 5, b: 3, n: 3, p: 1 };
    let html = '', lead = 0;
    for (const t in full) {
      html += pieceSvg(them, t).repeat(Math.max(0, full[t] - n(them, t)));
      lead += worth[t] * (n(color, t) - n(them, t));
    }
    box.innerHTML = html;
    if (lead > 0) box.appendChild(el('b', '', '+' + lead));
    return box;
  }

  function renderWho(node, color) {
    node.textContent = '';
    node.className = 'who' + (V && !V.st.over && bothSeated() && V.pos.turn === color ? ' turn' : '');
    node.appendChild(el('span', 'chip ' + color));
    const seat = mode === 'room' && G ? G.seats[color] : null;
    node.appendChild(el('span', 'nm', mode === 'local' ? COLOR[color] : seat ? seat.name : 'Empty seat'));
    if (mode === 'room' && seat) {
      const st = el('span', 'st');
      if (seat.id === ME) st.textContent = 'you';
      else if (presenceKnown(seat.id)) { const on = present(seat.id); st.appendChild(el('span', 'dot ' + (on ? 'on' : ''))); st.appendChild(document.createTextNode(on ? 'here' : 'away')); }
      node.appendChild(st);
    }
    if (V) node.appendChild(captured(color));
  }

  function resultText() {
    const st = V.st, me = mySeat();
    if (G.end && st.reason === 'resign') return (mode === 'room' && other(st.winner) === me ? 'You resigned. ' : seatName(other(st.winner)) + ' resigned. ') + wins(st.winner) + '.';
    if (G.end && st.reason === 'draw') return 'Draw by agreement.';
    if (!st.winner) return 'Draw: ' + st.reason + '.';
    if (st.reason === 'checkmate') return 'Checkmate. ' + wins(st.winner) + '.';
    const loser = mode === 'room' && other(st.winner) === me ? 'You have' : seatName(other(st.winner)) + ' has';
    return wins(st.winner) + '. ' + (st.reason === 'all pieces captured' ? loser + ' no pieces left.' : loser + ' no moves left.');
  }

  function renderSay() {
    const say = $('say'), acts = $('acts');
    say.textContent = ''; acts.textContent = '';
    const line = t => say.appendChild(el('p', '', t));
    if (!V) {
      line(notFound ? `No game with the code ${roomCode} was found. Check the code. The phone that created the game must have it open.` : `Looking for game ${roomCode}…`);
      return;
    }
    const me = mySeat(), room = mode === 'room', seated = room && !!me, watching = room && !me;
    const over = V.st.over, o = G.offer;
    if (over) line(resultText());
    else if (ui.confirm === 'resign') { line('Give up this game?'); say.appendChild(button('Yes, resign', resign)); say.appendChild(button('No', () => { ui.confirm = null; render(); }, true)); }
    else if (ui.confirm === 'draw') { line('End this game as a draw?'); say.appendChild(button('Yes, a draw', localDraw)); say.appendChild(button('No', () => { ui.confirm = null; render(); }, true)); }
    else if (room && !bothSeated()) line(seated ? 'Waiting for the other player to join.' : 'This game has a free seat.');
    else if (watching) line(`Watching. ${seatName(V.pos.turn)} to move.`);
    else {
      const mustTake = V.R.id === 'checkers' && V.legal.length && V.legal[0].cap.length;
      const extra = V.st.check ? ' You are in check.' : mustTake ? ' You must capture.' : '';
      if (ui.sel && ui.sel.path.length > 1) line('Keep capturing: tap the next square.');
      else if (room) line(V.pos.turn === me ? 'Your move.' + extra : `Waiting for ${seatName(V.pos.turn)}.`);
      else line(`${COLOR[V.pos.turn]} to move.` + (V.st.check ? ' Check.' : mustTake ? ' A capture is waiting.' : ''));
    }
    // A question from the other player sits above the buttons until it is answered.
    if (room && o && seated) {
      const what = { draw: 'offers a draw', undo: 'asks to take back the last move', rematch: 'wants to play again' }[o.kind];
      if (o.by !== me) { line(`${seatName(o.by)} ${what}.`); say.appendChild(button('Accept', () => answer(true))); say.appendChild(button('Decline', () => answer(false), true)); }
      else { line({ draw: 'Draw offered.', undo: 'Asked to take the move back.', rematch: 'Asked to play again.' }[o.kind] + ' Waiting for an answer.'); say.appendChild(button('Cancel', () => answer(false), true)); }
    }
    if (watching) {
      // A seat whose player has gone away can be taken, e.g. after reopening the link in another browser.
      if (Date.now() - joinedAt > 5000) for (const c of ['w', 'b']) if (G.seats[c] && presenceKnown(G.seats[c].id) && !present(G.seats[c].id)) acts.appendChild(button(`Play as ${COLOR[c]}`, () => takeOver(c), true));
      return;
    }
    if (room && !bothSeated()) return;
    if (over) {
      if (room) { const b = button('Play again', () => offer('rematch')); b.disabled = !!o; acts.appendChild(b); }
      else acts.appendChild(button('Play again', localAgain));
      acts.appendChild(button('Games list', leave, true));
      return;
    }
    const moved = room ? G.moves.some((m, i) => sideOfPly(i) === me) : G.moves.length > 0;
    const undo = button('Undo', room ? () => offer('undo') : localUndo, true);
    undo.disabled = !moved || (room && !!o);
    const draw = button('Draw', room ? () => offer('draw') : () => { ui.confirm = 'draw'; render(); }, true);
    draw.disabled = room && !!o;
    acts.appendChild(undo); acts.appendChild(draw);
    acts.appendChild(button('Resign', () => { ui.confirm = 'resign'; render(); }, true));
  }

  function renderSheet() {
    const sheet = $('sheet');
    sheet.textContent = '';
    if (!V) return;
    for (let i = 0; i < V.labels.length; i += 2) {
      const li = el('li');
      li.appendChild(el('span', '', (i / 2 + 1) + '.'));
      li.appendChild(el('span', i === V.labels.length - 1 ? 'now' : '', V.labels[i]));
      li.appendChild(el('span', i + 1 === V.labels.length - 1 ? 'now' : '', V.labels[i + 1] || ''));
      sheet.appendChild(li);
    }
    if (sheet._count !== V.labels.length) { sheet._count = V.labels.length; sheet.parentElement.scrollTop = sheet.parentElement.scrollHeight; }
  }

  const inviteUrl = () => location.origin + location.pathname + '#g-' + roomCode;
  function renderInvite() {
    const open = mode === 'room' && !!G && (ui.invite || (!!mySeat() && !bothSeated()));
    $('invite').hidden = !open;
    if (!open) return;
    $('inviteCode').textContent = roomCode;
    $('shareBtn').hidden = !navigator.share;
    $('inviteText').textContent = netState === 'online'
      ? 'On the other phone, open this page and type the code. Or send the link.'
      : 'This page is not connected to the game server yet, so the other phone cannot join.';
  }

  function renderNet() {
    const text = { connecting: 'Connecting to the game server…', online: 'Connected. Ready for two phones.', offline: 'This page cannot reach the game server.' }[netState];
    $('netDot').className = 'dot ' + (netState === 'online' ? 'on' : netState === 'offline' ? 'off' : '');
    const t = $('netText');
    t.textContent = text;
    if (netState === 'offline' && location.href.indexOf(WEB_URL) !== 0) {
      t.appendChild(document.createTextNode(' To play on two phones, open '));
      const a = el('a', '', 'the web version'); a.href = WEB_URL; a.target = '_blank'; a.rel = 'noopener';
      t.appendChild(a); t.appendChild(document.createTextNode('.'));
    }
    $('createBtn').disabled = netState === 'offline';
    $('joinBtn').disabled = netState === 'offline';
    const dot = $('linkDot');
    dot.hidden = mode !== 'room';
    dot.className = 'dot ' + (netState === 'online' ? 'on' : 'off');
    dot.title = netState === 'online' ? 'Connected' : 'Not connected';
    $('net').title = link.count() + ' of ' + link.total + ' connections up' + (netState === 'online' && link.slowOnly() ? ' (slow road only)' : '');
    if (mode === 'room') renderInvite();
  }

  function render(animate) {
    if (mode === 'lobby') return renderLobby();
    $('gameName').textContent = G ? (G.game === 'chess' ? 'Chess' : 'Checkers') : 'Game';
    const code = $('codeBtn');
    code.hidden = mode !== 'room';
    code.textContent = roomCode || '';
    code.setAttribute('aria-label', 'Game code ' + roomCode + '. Show the invitation.');
    $('soundUse').setAttribute('href', prefs.sound ? '#ic-sound' : '#ic-mute');
    $('soundBtn').setAttribute('aria-label', prefs.sound ? 'Sound is on. Turn it off.' : 'Sound is off. Turn it on.');
    const top = flipped() ? 'w' : 'b';
    renderWho($('whoTop'), top);
    renderWho($('whoBottom'), other(top));
    if (V) renderBoard(animate);
    else cells.forEach((b, k) => { b.className = 'sq' + (((k & 7) + (k >> 3)) % 2 ? ' d' : ''); b.innerHTML = ''; b._sig = null; b.removeAttribute('aria-label'); });
    const promo = $('promo'), row = $('promoRow');
    promo.hidden = !ui.promo;
    row.textContent = '';
    if (ui.promo) for (const m of ui.promo) {
      const b = el('button'); b.type = 'button';
      b.innerHTML = pieceSvg(V.pos.turn, m.promo);
      b.setAttribute('aria-label', PIECE[m.promo]);
      b.addEventListener('click', () => commit(m));
      row.appendChild(b);
    }
    renderSay();
    renderSheet();
    renderInvite();
    renderNet();
    document.title = (mode === 'room' && canAct() ? 'Your move · ' : '') + BASE_TITLE;
  }

  // ---------- the games list ----------
  function seg(id, key) {
    $(id).addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      prefs[key] = b.dataset.v; savePrefs(); renderLobby();
    });
  }
  function renderLobby() {
    for (const [id, key] of [['segGame', 'game'], ['segRules', 'rules'], ['segSide', 'side']]) {
      for (const b of $(id).children) b.setAttribute('aria-pressed', String(b.dataset.v === prefs[key]));
    }
    $('rulesOpt').hidden = prefs.game !== 'checkers';
    $('rulesHint').textContent = RULES_HINT[prefs.rules];
    // The strip at the top: White's two back rows in the starting position of the chosen game.
    const R = GAMES[prefs.game], pos = R.start(prefs.rules), strip = $('strip');
    let html = '';
    for (const r of [1, 0]) for (let f = 0; f < 8; f++) {
      const p = R.piece(pos, r * 8 + f);
      html += `<i class="${(f + r) % 2 ? '' : 'd'}">${p ? pieceSvg(p.c, p.t) : ''}</i>`;
    }
    strip.innerHTML = html;
    const local = clean(store.get('local', null), true);
    $('localBtn').textContent = local && local.moves.length && !local.end ? 'Continue the game on this phone' : 'Play on this phone';
    const list = $('savedList');
    list.textContent = '';
    for (const code of store.get('rooms', [])) {
      const doc = clean(store.get('room.' + code, null));
      const view = doc && build(doc);
      if (!view) continue;
      const me = doc.seats.w && doc.seats.w.id === ME ? 'w' : doc.seats.b && doc.seats.b.id === ME ? 'b' : null;
      const opp = me && doc.seats[other(me)] ? doc.seats[other(me)].name : null;
      const li = el('li'), open = el('button', 'open');
      open.type = 'button';
      open.appendChild(el('b', '', code + ' · ' + (doc.game === 'chess' ? 'Chess' : 'Checkers')));
      open.appendChild(el('span', '', (opp ? 'with ' + opp + ' · ' : '') + (view.st.over ? 'finished' : !me ? 'watching' : view.pos.turn === me ? 'your move' : 'their move')));
      open.addEventListener('click', () => enterRoom(code));
      const drop = el('button', 'drop', '×');
      drop.type = 'button';
      drop.setAttribute('aria-label', 'Forget game ' + code);
      drop.addEventListener('click', () => { store.del('room.' + code); store.set('rooms', store.get('rooms', []).filter(c => c !== code)); renderLobby(); });
      li.appendChild(open); li.appendChild(drop); list.appendChild(li);
    }
    $('savedCard').hidden = !list.children.length;
    renderNet();
  }

  function join(code) {
    const msg = $('joinMsg');
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!CODE_RE.test(code)) { msg.textContent = 'A game code has 5 letters or digits, like KQ7RB.'; msg.hidden = false; return; }
    msg.hidden = true;
    enterRoom(code);
  }
  function fromHash() {
    const m = /^#g-([A-Za-z0-9]{5})$/.exec(location.hash);
    if (!m) return false;
    const code = m[1].toUpperCase();
    if (mode === 'room' && roomCode === code) return true;
    if (!CODE_RE.test(code)) return false;
    if (tidyName(prefs.name)) { enterRoom(code); return true; }
    // First visit from an invitation link: ask for a name, then one tap joins.
    $('joinCode').value = code;
    const msg = $('joinMsg');
    msg.textContent = 'You are invited to game ' + code + '. Type your name above, then tap Join.';
    msg.hidden = false;
    return false;
  }

  // ---------- sound (a short wooden knock; needs one tap first, as phones require) ----------
  let audio = null;
  function unlockAudio() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) { audio = null; }
  }
  function knock(at, freq, len, vol) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, at);
    o.frequency.exponentialRampToValueAtTime(freq * 0.55, at + len);
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + len);
    o.connect(g); g.connect(audio.destination);
    o.start(at); o.stop(at + len + 0.02);
  }
  function playSound(kind) {
    if (!prefs.sound || !audio || audio.state !== 'running') return;
    try {
      const t = audio.currentTime + 0.01;
      if (kind === 'move') knock(t, 330, 0.09, 0.5);
      if (kind === 'take') { knock(t, 240, 0.08, 0.6); knock(t + 0.07, 360, 0.1, 0.5); }
      if (kind === 'over') { knock(t + 0.25, 392, 0.22, 0.35); knock(t + 0.45, 523, 0.22, 0.35); knock(t + 0.65, 659, 0.4, 0.35); }
    } catch (e) { /* sound is optional */ }
  }

  // ---------- wiring ----------
  function start(saved) {
    if (start.done) return;
    start.done = true;
    makeBoard();
    $('playerName').value = prefs.name;
    $('playerName').addEventListener('input', e => { prefs.name = tidyName(e.target.value); savePrefs(); });
    seg('segGame', 'game'); seg('segRules', 'rules'); seg('segSide', 'side');
    $('createBtn').addEventListener('click', createRoom);
    $('localBtn').addEventListener('click', () => {
      const old = clean(store.get('local', null), true);
      startLocal(!(old && old.moves.length && !old.end));
    });
    $('joinForm').addEventListener('submit', e => { e.preventDefault(); join($('joinCode').value); });
    $('backBtn').addEventListener('click', leave);
    $('flipBtn').addEventListener('click', () => { ui.flipped = !ui.flipped; render(); });
    $('soundBtn').addEventListener('click', () => { prefs.sound = !prefs.sound; savePrefs(); unlockAudio(); render(); playSound('move'); });
    $('codeBtn').addEventListener('click', () => { ui.invite = !ui.invite; render(); if (ui.invite) $('invite').scrollIntoView({ block: 'nearest' }); });
    $('promoCancel').addEventListener('click', () => { ui.promo = null; ui.sel = null; render(); });
    $('shareBtn').addEventListener('click', () => {
      try { navigator.share({ title: BASE_TITLE, text: 'Join my game. The code is ' + roomCode + '.', url: inviteUrl() }).catch(() => {}); } catch (e) { /* not available */ }
    });
    $('copyBtn').addEventListener('click', () => {
      const box = $('inviteUrl'), btn = $('copyBtn');
      const fallback = () => { box.hidden = false; box.value = inviteUrl(); box.focus(); box.select(); };
      try { navigator.clipboard.writeText(inviteUrl()).then(() => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy the link'; }, 1600); }, fallback); } catch (e) { fallback(); }
    });
    for (const ev of ['click', 'touchend', 'keydown']) document.addEventListener(ev, unlockAudio, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { link.wake(); hello(); } });
    window.addEventListener('online', () => link.wake());
    window.addEventListener('pagehide', () => hello(true));
    window.addEventListener('hashchange', () => { if (!fromHash() && mode === 'room' && !location.hash.replace('#', '')) leave(); });
    // Say "still here" now and then, and let a silent opponent fade to "away".
    setInterval(() => { if (mode === 'room') { if (!document.hidden) hello(false, true); render(); } }, 20000);
    setTimeout(() => { if (netState === 'connecting') { netState = 'offline'; renderNet(); } }, 7000);
    link.start();

    if (saved && saved.mode === 'room' && CODE_RE.test(saved.code || '')) enterRoom(saved.code);
    else if (saved && saved.mode === 'local') startLocal(false);
    else if (!fromHash()) renderLobby();
    if (mode === 'lobby') renderLobby();
  }

  // Inside Claude a new version of the page reloads it; this puts you back in the game you were in.
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ mode, code: roomCode }));
  if (hot && hot.ready) { hot.ready(start); setTimeout(() => start({}), 1500); }
  else start((hot && hot.data) || {});
})();

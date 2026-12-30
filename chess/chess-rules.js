// chess-rules.js — the rules of chess, with no screen code.
// Squares are numbers 0..63: square = rank * 8 + file, a1 = 0, h1 = 7, a8 = 56.
// Pieces are letters: capital = White (P N B R Q K), small = Black. '' = empty.
(function (root) {
  'use strict';

  const FILES = 'abcdefgh';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  const sqName = s => FILES[s & 7] + ((s >> 3) + 1);
  const sqOf = n => FILES.indexOf(n[0]) + (n.charCodeAt(1) - 49) * 8;
  const colorOf = p => (p ? (p < 'a' ? 'w' : 'b') : null);
  const other = c => (c === 'w' ? 'b' : 'w');
  const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

  function fromFEN(fen) {
    const [rows, turn, cr, ep, half, full] = fen.trim().split(/\s+/);
    const b = new Array(64).fill('');
    rows.split('/').forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') f += +ch;
        else b[(7 - i) * 8 + f++] = ch;
      }
    });
    return {
      b, turn: turn || 'w',
      cr: !cr || cr === '-' ? '' : cr,
      ep: !ep || ep === '-' ? -1 : sqOf(ep),
      half: +half || 0, full: +full || 1,
    };
  }

  const start = () => fromFEN(START_FEN);

  // Is square `sq` attacked by any piece of colour `by`?
  function attacked(b, sq, by) {
    const f = sq & 7, r = sq >> 3, w = by === 'w';
    const pr = w ? r - 1 : r + 1, P = w ? 'P' : 'p';
    if (pr >= 0 && pr < 8) {
      if (f > 0 && b[pr * 8 + f - 1] === P) return true;
      if (f < 7 && b[pr * 8 + f + 1] === P) return true;
    }
    const N = w ? 'N' : 'n', K = w ? 'K' : 'k', B = w ? 'B' : 'b', R = w ? 'R' : 'r', Q = w ? 'Q' : 'q';
    for (const [df, dr] of KNIGHT) if (onBoard(f + df, r + dr) && b[(r + dr) * 8 + f + df] === N) return true;
    for (const [df, dr] of KING) if (onBoard(f + df, r + dr) && b[(r + dr) * 8 + f + df] === K) return true;
    for (const [df, dr] of DIAG) {
      let ff = f + df, rr = r + dr;
      while (onBoard(ff, rr)) {
        const p = b[rr * 8 + ff];
        if (p) { if (p === B || p === Q) return true; break; }
        ff += df; rr += dr;
      }
    }
    for (const [df, dr] of ORTH) {
      let ff = f + df, rr = r + dr;
      while (onBoard(ff, rr)) {
        const p = b[rr * 8 + ff];
        if (p) { if (p === R || p === Q) return true; break; }
        ff += df; rr += dr;
      }
    }
    return false;
  }

  const kingSq = (b, c) => b.indexOf(c === 'w' ? 'K' : 'k');
  const inCheck = pos => attacked(pos.b, kingSq(pos.b, pos.turn), other(pos.turn));

  // Every move the pieces could make, before checking whether it leaves our own king in check.
  function pseudoMoves(pos) {
    const out = [], b = pos.b, us = pos.turn, them = other(us);
    const add = (from, to, extra) => out.push(Object.assign({ from, to, path: [from, to] }, extra));
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p || colorOf(p) !== us) continue;
      const t = p.toLowerCase(), f = s & 7, r = s >> 3;
      if (t === 'p') {
        const dir = us === 'w' ? 1 : -1, homeRank = us === 'w' ? 1 : 6, lastRank = us === 'w' ? 7 : 0;
        const r1 = r + dir;
        if (r1 < 0 || r1 > 7) continue;
        const addPawn = to => {
          if (r1 === lastRank) for (const promo of 'qrbn') add(s, to, { promo });
          else add(s, to);
        };
        const one = r1 * 8 + f;
        if (!b[one]) {
          addPawn(one);
          if (r === homeRank && !b[one + dir * 8]) add(s, one + dir * 8);
        }
        for (const df of [-1, 1]) {
          const ff = f + df;
          if (ff < 0 || ff > 7) continue;
          const to = r1 * 8 + ff;
          if (b[to] && colorOf(b[to]) === them) addPawn(to);
          else if (to === pos.ep) add(s, to, { ep: true });
        }
      } else if (t === 'n' || t === 'k') {
        for (const [df, dr] of t === 'n' ? KNIGHT : KING) {
          if (!onBoard(f + df, r + dr)) continue;
          const to = (r + dr) * 8 + f + df;
          if (colorOf(b[to]) !== us) add(s, to);
        }
      } else {
        const dirs = t === 'b' ? DIAG : t === 'r' ? ORTH : KING;
        for (const [df, dr] of dirs) {
          let ff = f + df, rr = r + dr;
          while (onBoard(ff, rr)) {
            const to = rr * 8 + ff;
            if (!b[to]) add(s, to);
            else { if (colorOf(b[to]) === them) add(s, to); break; }
            ff += df; rr += dr;
          }
        }
      }
    }
    // Castling: king and rook unmoved, squares between empty, king not in, through or into check.
    const home = us === 'w' ? 0 : 56, K = us === 'w' ? 'K' : 'k', R = us === 'w' ? 'R' : 'r';
    const e = home + 4;
    if (b[e] === K) {
      if (pos.cr.includes(us === 'w' ? 'K' : 'k') && b[home + 7] === R && !b[e + 1] && !b[e + 2] &&
        !attacked(b, e, them) && !attacked(b, e + 1, them) && !attacked(b, e + 2, them)) add(e, e + 2, { castle: 'K' });
      if (pos.cr.includes(us === 'w' ? 'Q' : 'q') && b[home] === R && !b[e - 1] && !b[e - 2] && !b[e - 3] &&
        !attacked(b, e, them) && !attacked(b, e - 1, them) && !attacked(b, e - 2, them)) add(e, e - 2, { castle: 'Q' });
    }
    return out;
  }

  // The position after a move. The old position is left untouched.
  function play(pos, m) {
    const b = pos.b.slice(), us = pos.turn, p = b[m.from], t = p.toLowerCase(), victim = b[m.to];
    b[m.from] = '';
    if (m.ep) b[m.to + (us === 'w' ? -8 : 8)] = '';
    b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : p;
    if (m.castle === 'K') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = ''; }
    if (m.castle === 'Q') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = ''; }
    let cr = pos.cr;
    if (t === 'k') cr = cr.replace(us === 'w' ? /[KQ]/g : /[kq]/g, '');
    for (const s of [m.from, m.to]) {
      if (s === 0) cr = cr.replace('Q', '');
      else if (s === 7) cr = cr.replace('K', '');
      else if (s === 56) cr = cr.replace('q', '');
      else if (s === 63) cr = cr.replace('k', '');
    }
    return {
      b, turn: other(us), cr,
      ep: t === 'p' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1,
      half: t === 'p' || victim || m.ep ? 0 : pos.half + 1,
      full: pos.full + (us === 'b' ? 1 : 0),
    };
  }

  // Legal moves: the ones that do not leave our own king attacked.
  function moves(pos) {
    const us = pos.turn, them = other(us);
    return pseudoMoves(pos).filter(m => {
      const n = play(pos, m);
      return !attacked(n.b, kingSq(n.b, us), them);
    });
  }

  // A fingerprint of the position, used to spot the same position coming up three times.
  function key(pos) {
    let ep = -1;
    if (pos.ep >= 0) {
      const P = pos.turn === 'w' ? 'P' : 'p', r = (pos.ep >> 3) + (pos.turn === 'w' ? -1 : 1), f = pos.ep & 7;
      if ((f > 0 && pos.b[r * 8 + f - 1] === P) || (f < 7 && pos.b[r * 8 + f + 1] === P)) ep = pos.ep;
    }
    return pos.b.map(p => p || '.').join('') + pos.turn + pos.cr + ep;
  }

  // Neither side can ever give mate: bare kings, one knight or bishop, or bishops all on one colour.
  function insufficient(b) {
    const rest = [];
    for (let s = 0; s < 64; s++) {
      const t = b[s].toLowerCase();
      if (t && t !== 'k') rest.push({ t, shade: ((s & 7) + (s >> 3)) % 2 });
    }
    if (!rest.length) return true;
    if (rest.length === 1) return rest[0].t === 'n' || rest[0].t === 'b';
    return rest.every(x => x.t === 'b' && x.shade === rest[0].shade);
  }

  // Is the game over? `keys` is the list of fingerprints of every position so far, this one included.
  function status(pos, keys) {
    const check = inCheck(pos);
    if (!moves(pos).length) {
      return check ? { over: true, winner: other(pos.turn), reason: 'checkmate', check }
        : { over: true, winner: null, reason: 'stalemate', check };
    }
    if (insufficient(pos.b)) return { over: true, winner: null, reason: 'not enough pieces to win', check };
    if (pos.half >= 100) return { over: true, winner: null, reason: '50 moves without a capture or pawn move', check };
    if (keys) {
      const k = key(pos);
      if (keys.filter(x => x === k).length >= 3) return { over: true, winner: null, reason: 'same position three times', check };
    }
    return { over: false, winner: null, reason: '', check };
  }

  const str = m => sqName(m.from) + sqName(m.to) + (m.promo || '');
  const find = (pos, s) => moves(pos).find(m => str(m) === s) || null;

  // Squares emptied by a capture (en passant takes a pawn that is not on the landing square).
  function captures(pos, m) {
    if (m.ep) return [m.to + (pos.turn === 'w' ? -8 : 8)];
    return pos.b[m.to] ? [m.to] : [];
  }

  // Standard short notation: Nf3, exd5, O-O, e8=Q+, Qxf7#.
  function label(pos, m) {
    let base;
    if (m.castle) base = m.castle === 'K' ? 'O-O' : 'O-O-O';
    else {
      const p = pos.b[m.from].toUpperCase(), cap = pos.b[m.to] || m.ep;
      if (p === 'P') base = (cap ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      else {
        const rivals = moves(pos).filter(o => o.to === m.to && o.from !== m.from && pos.b[o.from] === pos.b[m.from]);
        let dis = '';
        if (rivals.length) {
          if (!rivals.some(o => (o.from & 7) === (m.from & 7))) dis = FILES[m.from & 7];
          else if (!rivals.some(o => (o.from >> 3) === (m.from >> 3))) dis = String((m.from >> 3) + 1);
          else dis = sqName(m.from);
        }
        base = p + dis + (cap ? 'x' : '') + sqName(m.to);
      }
    }
    const n = play(pos, m);
    return base + (inCheck(n) ? (moves(n).length ? '+' : '#') : '');
  }

  function piece(pos, s) {
    const p = pos.b[s];
    return p ? { c: colorOf(p), t: p.toLowerCase() } : null;
  }

  const api = { id: 'chess', start, fromFEN, moves, play, key, status, str, find, captures, label, piece, inCheck, kingSq, sqName, sqOf };
  root.ChessRules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

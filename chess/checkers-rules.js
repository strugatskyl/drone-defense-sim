// checkers-rules.js — the rules of checkers, with no screen code. Two rule sets:
//   'ru' Russian: men capture backwards too, kings fly along the whole diagonal,
//        a man that reaches the last row while capturing goes on capturing as a king.
//   'us' American: men capture forwards only, kings step one square, crowning ends the move.
// In both, capturing is compulsory and a capture must be carried on to its end.
// Squares are numbers 0..63: square = rank * 8 + file, a1 = 0. Pieces sit on dark squares (a1 is dark).
// Pieces are letters: 'w' 'b' men, 'W' 'B' kings. White starts at the bottom and moves first.
(function (root) {
  'use strict';

  const FILES = 'abcdefgh';
  const DIAG = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
  const RULES = {
    ru: { name: 'Russian', backCapture: true, flying: true, crownContinues: true, quietLimit: 30 },
    us: { name: 'American', backCapture: false, flying: false, crownContinues: false, quietLimit: 80 },
  };

  const sqName = s => FILES[s & 7] + ((s >> 3) + 1);
  const sqOf = n => FILES.indexOf(n[0]) + (n.charCodeAt(1) - 49) * 8;
  const colorOf = p => (p ? p.toLowerCase() : null);
  const isKing = p => p === 'W' || p === 'B';
  const other = c => (c === 'w' ? 'b' : 'w');
  const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
  const lastRank = c => (c === 'w' ? 7 : 0);

  function start(variant) {
    const b = new Array(64).fill('');
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      if ((r + f) % 2) continue;
      if (r < 3) b[r * 8 + f] = 'w';
      if (r > 4) b[r * 8 + f] = 'b';
    }
    return { b, turn: 'w', v: RULES[variant] ? variant : 'ru', quiet: 0 };
  }

  // Build a position from a short description, e.g. set('ru', 'w', { W: 'a1', b: 'd4 f4' }). Used by tests.
  function set(variant, turn, pieces) {
    const b = new Array(64).fill('');
    for (const p in pieces) for (const n of pieces[p].split(/\s+/).filter(Boolean)) b[sqOf(n)] = p;
    return { b, turn, v: variant, quiet: 0 };
  }

  // Single jumps open to `piece` standing on `s`. Pieces already jumped in this move stay on the
  // board until the move ends: they cannot be jumped twice and they still block the way.
  function jumpsFrom(b, s, piece, R, taken) {
    const us = colorOf(piece), king = isKing(piece), f = s & 7, r = s >> 3, out = [];
    const forward = us === 'w' ? 1 : -1;
    for (const [df, dr] of DIAG) {
      if (!king && !R.backCapture && dr !== forward) continue;
      if (king && R.flying) {
        let ff = f + df, rr = r + dr;
        while (onBoard(ff, rr) && !b[rr * 8 + ff]) { ff += df; rr += dr; }
        if (!onBoard(ff, rr)) continue;
        const over = rr * 8 + ff;
        if (colorOf(b[over]) === us || taken.includes(over)) continue;
        ff += df; rr += dr;
        while (onBoard(ff, rr) && !b[rr * 8 + ff]) { out.push({ over, to: rr * 8 + ff }); ff += df; rr += dr; }
      } else {
        if (!onBoard(f + 2 * df, r + 2 * dr)) continue;
        const over = (r + dr) * 8 + f + df, to = (r + 2 * dr) * 8 + f + 2 * df;
        if (b[over] && colorOf(b[over]) !== us && !taken.includes(over) && !b[to]) out.push({ over, to });
      }
    }
    return out;
  }

  // Follow every capture to its end and collect the complete moves.
  function extend(b, s, piece, R, taken, path, out) {
    let jumps = jumpsFrom(b, s, piece, R, taken);
    if (!jumps.length) {
      if (path.length > 1) out.push({ from: path[0], to: s, path: path.slice(), cap: taken.slice(), piece });
      return;
    }
    if (R.flying && isKing(piece)) {
      // A flying king that can choose where to land must land where it can capture again, if such a square exists.
      const goesOn = j => jumpsFrom(b, j.to, piece, R, taken.concat(j.over)).length > 0;
      const overs = [...new Set(jumps.map(j => j.over))];
      jumps = overs.flatMap(o => {
        const group = jumps.filter(j => j.over === o), better = group.filter(goesOn);
        return better.length ? better : group;
      });
    }
    for (const j of jumps) {
      taken.push(j.over); path.push(j.to);
      const crowned = !isKing(piece) && (j.to >> 3) === lastRank(colorOf(piece));
      if (crowned && !R.crownContinues) {
        out.push({ from: path[0], to: j.to, path: path.slice(), cap: taken.slice(), piece: piece.toUpperCase() });
      } else {
        extend(b, j.to, crowned ? piece.toUpperCase() : piece, R, taken, path, out);
      }
      path.pop(); taken.pop();
    }
  }

  // Legal moves. Each has path (every square the piece stands on), cap (captured squares) and
  // piece (what it is when the move ends: a man may have become a king).
  function moves(pos) {
    const R = RULES[pos.v], us = pos.turn, b = pos.b, caps = [];
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p || colorOf(p) !== us) continue;
      const lifted = b.slice();
      lifted[s] = '';
      extend(lifted, s, p, R, [], [s], caps);
    }
    if (caps.length) return caps;
    const out = [], forward = us === 'w' ? 1 : -1;
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p || colorOf(p) !== us) continue;
      const f = s & 7, r = s >> 3, king = isKing(p);
      for (const [df, dr] of DIAG) {
        if (!king && dr !== forward) continue;
        let ff = f + df, rr = r + dr;
        while (onBoard(ff, rr) && !b[rr * 8 + ff]) {
          const to = rr * 8 + ff;
          out.push({ from: s, to, path: [s, to], cap: [], piece: !king && rr === lastRank(us) ? p.toUpperCase() : p });
          if (!(king && R.flying)) break;
          ff += df; rr += dr;
        }
      }
    }
    return out;
  }

  function play(pos, m) {
    const b = pos.b.slice(), was = b[m.from];
    b[m.from] = '';
    for (const c of m.cap) b[c] = '';
    b[m.to] = m.piece;
    return { b, turn: other(pos.turn), v: pos.v, quiet: m.cap.length || !isKing(was) ? 0 : pos.quiet + 1 };
  }

  const key = pos => pos.b.map(p => p || '.').join('') + pos.turn;

  function status(pos, keys) {
    if (!moves(pos).length) {
      const left = pos.b.some(p => colorOf(p) === pos.turn);
      return { over: true, winner: other(pos.turn), reason: left ? 'no moves left' : 'all pieces captured', check: false };
    }
    const limit = RULES[pos.v].quietLimit;
    if (pos.quiet >= limit) return { over: true, winner: null, reason: (limit / 2) + ' moves each with kings only and no capture', check: false };
    if (keys) {
      const k = key(pos);
      if (keys.filter(x => x === k).length >= 3) return { over: true, winner: null, reason: 'same position three times', check: false };
    }
    return { over: false, winner: null, reason: '', check: false };
  }

  const str = m => m.path.map(sqName).join('');
  const find = (pos, s) => moves(pos).find(m => str(m) === s) || null;
  const captures = (pos, m) => m.cap;
  const label = (pos, m) => m.path.map(sqName).join(m.cap.length ? 'x' : '-');

  function piece(pos, s) {
    const p = pos.b[s];
    return p ? { c: colorOf(p), t: isKing(p) ? 'king' : 'man' } : null;
  }

  const api = { id: 'checkers', RULES, start, set, moves, play, key, status, str, find, captures, label, piece, sqName, sqOf };
  root.CheckersRules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

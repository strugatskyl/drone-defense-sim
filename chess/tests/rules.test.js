// Checks the rule engines against published move counts ("perft") and hand-made positions.
const path = require('path');
const C = require(path.join(__dirname, '../chess-rules.js'));
const K = require(path.join(__dirname, '../checkers-rules.js'));

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`));
};
const perft = (R, pos, d) => (d === 0 ? 1 : R.moves(pos).reduce((n, m) => n + perft(R, R.play(pos, m), d - 1), 0));

// ---- chess perft (chessprogramming.org reference positions)
const chessCases = [
  ['start', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281]],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['pos3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238, 674624]],
  ['pos4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333]],
  ['pos5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ['pos6', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890]],
];
for (const [name, fen, counts] of chessCases) {
  counts.forEach((want, i) => eq(`chess perft ${name} d${i + 1}`, perft(C, C.fromFEN(fen), i + 1), want));
}

// ---- chess: a few whole games and endings
function playAll(R, pos, list) {
  const keys = [R.key(pos)], labels = [];
  for (const s of list) {
    const m = R.find(pos, s);
    if (!m) throw new Error('illegal ' + s + ' after ' + labels.join(' '));
    labels.push(R.label(pos, m));
    pos = R.play(pos, m);
    keys.push(R.key(pos));
  }
  return { pos, keys, labels };
}
let g = playAll(C, C.start(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
eq('fool\'s mate status', C.status(g.pos, g.keys), { over: true, winner: 'b', reason: 'checkmate', check: true });
eq('fool\'s mate notation', g.labels, ['f3', 'e5', 'g4', 'Qh4#']);
g = playAll(C, C.start(), ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'e1g1', 'g8f6', 'd2d4', 'e5d4', 'e4e5', 'd7d5', 'e5d6']);
eq('castle + en passant notation', g.labels.slice(6), ['O-O', 'Nf6', 'd4', 'exd4', 'e5', 'd5', 'exd6']);
eq('en passant removed the pawn', g.pos.b[C.sqOf('d5')], '');
g = playAll(C, C.start(), ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
eq('threefold repetition', C.status(g.pos, g.keys).reason, 'same position three times');
eq('stalemate', C.status(C.fromFEN('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), null), { over: true, winner: null, reason: 'stalemate', check: false });
eq('K+B v K is a draw', C.status(C.fromFEN('8/8/4k3/8/8/2B5/4K3/8 w - - 0 1'), null).over, true);
eq('K+R v K is not', C.status(C.fromFEN('8/8/4k3/8/8/2R5/4K3/8 w - - 0 1'), null).over, false);
eq('promotion choices', C.moves(C.fromFEN('8/4P3/8/8/8/k7/8/K7 w - - 0 1')).filter(m => m.promo).map(m => m.promo).join(''), 'qrbn');
const rr = C.fromFEN('R6R/8/8/8/8/8/4K3/6k1 w - - 0 1');
eq('rook disambiguation', C.label(rr, C.find(rr, 'a8d8')), 'Rad8');

// ---- checkers perft from the starting position
[7, 49, 302, 1469, 7482, 37986, 190146, 929905].forEach((want, i) => eq(`russian checkers perft d${i + 1}`, perft(K, K.start('ru'), i + 1), want));
[7, 49, 302, 1469, 7361, 36768, 179740, 845931].forEach((want, i) => eq(`american checkers perft d${i + 1}`, perft(K, K.start('us'), i + 1), want));

// ---- checkers: hand-made positions
const labels = pos => K.moves(pos).map(m => K.label(pos, m)).sort();
eq('ru: flying king on an empty board', labels(K.set('ru', 'w', { W: 'a1' })).length, 7);
eq('us: short king', labels(K.set('us', 'w', { W: 'd4' })), ['d4-c3', 'd4-c5', 'd4-e3', 'd4-e5']);
eq('ru: king may land anywhere behind the piece', labels(K.set('ru', 'w', { W: 'a1', b: 'd4' })), ['a1xe5', 'a1xf6', 'a1xg7', 'a1xh8']);
eq('ru: king must land where it can capture again', labels(K.set('ru', 'w', { W: 'a1', b: 'd4 f4' })), ['a1xe5xg3', 'a1xe5xh2']);
eq('ru: a jumped piece blocks and cannot be jumped twice', labels(K.set('ru', 'w', { W: 'a1', b: 'b2 b4' })), ['a1xc3xa5']);
eq('ru: man captures backwards', labels(K.set('ru', 'w', { w: 'c5', b: 'b4' })), ['c5xa3']);
eq('us: man does not capture backwards', labels(K.set('us', 'w', { w: 'c5', b: 'b4' })), ['c5-b6', 'c5-d6']);
eq('capture is compulsory', labels(K.set('ru', 'w', { w: 'a1 c3', b: 'd4' })), ['c3xe5']);
eq('ru: man may choose which way to capture', labels(K.set('ru', 'w', { w: 'f6', b: 'g7 e5' })), ['f6xd4', 'f6xh8']);
eq('ru: crowned mid-capture, then captures at a distance as a king', labels(K.set('ru', 'w', { w: 'c6', b: 'd7 g6' })), ['c6xe8xh5']);
eq('us: crowning ends the move', labels(K.set('us', 'w', { w: 'c6', b: 'd7 f7' })), ['c6xe8']);
eq('ru: same shape keeps capturing as a king', labels(K.set('ru', 'w', { w: 'c6', b: 'd7 f7' })), ['c6xe8xg6', 'c6xe8xh5']);
eq('double jump', labels(K.set('us', 'w', { w: 'a1', b: 'b2 d4' })), ['a1xc3xe5']);
let p = K.set('ru', 'w', { w: 'c6', b: 'd7 f7' });
p = K.play(p, K.find(p, 'c6e8g6'));
eq('captured pieces leave the board, man is crowned', [p.b[K.sqOf('d7')], p.b[K.sqOf('f7')], p.b[K.sqOf('g6')]], ['', '', 'W']);
eq('no pieces left: the other side wins', K.status(p, null), { over: true, winner: 'w', reason: 'all pieces captured', check: false });
eq('blocked: no moves left', K.status(K.set('us', 'b', { b: 'a3', w: 'b2 c1' }), null).reason, 'no moves left');

console.log(failed ? `\n${failed} FAILED` : '\nall rule checks passed');
process.exit(failed ? 1 : 0);

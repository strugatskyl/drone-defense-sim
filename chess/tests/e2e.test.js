// Two phones (two separate browser profiles) play through local relays; a third one watches.
const { chromium } = require('playwright-core');
const startBroker = require('./broker.js');
const serve = require('./serve.js');
const ntfyMock = require('./ntfy-mock.js');
const C = require('../chess-rules.js');
const K = require('../checkers-rules.js');

const BASE = 'http://127.0.0.1:8100/';
const RELAYS = ['ws://127.0.0.1:9101/mqtt', 'ws://127.0.0.1:9102/mqtt'];
const HTTP = 'http://127.0.0.1:9200/';
const SHOTS = process.env.SHOTS || require('path').join(__dirname, 'shots');
const wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, extra) => { if (!ok) failed++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); };

// slow = true makes a phone that cannot use WebSockets at all (only the web-request road).
async function phone(browser, dark, slow) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: dark ? 'dark' : 'light' });
  await ctx.addInitScript(cfg => { window.CB_TEST_RELAYS = cfg.relays; window.CB_TEST_HTTP = cfg.http; }, { relays: slow ? [] : RELAYS, http: HTTP });
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: serve.fontCss }));
  const page = await ctx.newPage();
  page.on('pageerror', e => { failed++; console.log('PAGE ERROR', e.message); });
  page.on('console', m => { if (m.type() === 'error' && !/WebSocket|ERR_CONNECTION/.test(m.text())) console.log('console error:', m.text()); });
  return page;
}
const sq = n => C.sqOf(n);
const tap = (page, name) => page.click(`#board [data-sq="${sq(name)}"]`);
const mv = async (page, s) => { for (const n of s.match(/[a-h][1-8]/g)) await tap(page, n); };
const say = page => page.locator('#say').innerText();
const pieceAt = (page, name) => page.locator(`#board [data-sq="${sq(name)}"]`).getAttribute('aria-label');
const until = async (fn, ms = 4000) => { const t = Date.now(); for (;;) { try { if (await fn()) return true; } catch (e) { /* retry */ } if (Date.now() - t > ms) return false; await wait(60); } };

(async () => {
  const b1 = await startBroker(9101), b2 = await startBroker(9102);
  const srv = await serve(8100);
  const ntfy = await ntfyMock(9200);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });

  // ---------- chess on two phones ----------
  const A = await phone(browser), B = await phone(browser, true);
  await A.goto(BASE);
  await A.fill('#playerName', 'Dad');
  await until(async () => (await A.locator('#netText').innerText()).startsWith('Connected'));
  await A.screenshot({ path: SHOTS + '/1-lobby.png', fullPage: true });
  await A.click('#segSide [data-v="w"]');
  await A.click('#createBtn');
  const code = await A.locator('#inviteCode').innerText();
  check('game code made', /^[A-HJ-NP-Z2-9]{5}$/.test(code), code);
  check('host waits', (await say(A)).includes('Waiting for the other player'));
  await A.screenshot({ path: SHOTS + '/2-invite.png' });

  await B.goto(BASE + '#g-' + code);
  check('invited player is asked for a name', (await B.locator('#joinMsg').innerText()).includes('invited to game ' + code));
  await B.fill('#playerName', 'Misha');
  await B.click('#joinBtn');
  check('guest sits as Black', await until(async () => (await say(B)).includes('Waiting for Dad')), await say(B));
  check('host sees guest', await until(async () => (await A.locator('#whoTop').innerText()).toUpperCase().includes('MISHA')));
  check('host to move', (await say(A)).includes('Your move'));
  check('guest sees own pieces at the bottom', (await B.locator('#board .sq').first().getAttribute('aria-label')).startsWith('h1'));

  const game = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'];
  for (let i = 0; i < game.length; i++) {
    const me = i % 2 ? B : A, them = i % 2 ? A : B, to = game[i].slice(2, 4);
    if (i === 2) { await tap(A, 'f1'); await wait(100); await A.screenshot({ path: SHOTS + '/3-chess-selected.png' }); }
    await mv(me, game[i]);
    check('move ' + game[i] + ' reaches the other phone', await until(async () => ((await pieceAt(them, to)) || '').includes(i % 2 ? 'Black' : 'White')), await pieceAt(them, to));
    if (i === 3) { await wait(300); await B.screenshot({ path: SHOTS + '/4-chess-black-dark.png' }); }
  }
  check('winner sees the result', (await say(A)).includes('Checkmate. You win.'), await say(A));
  check('loser sees the result', await until(async () => (await say(B)).includes('Checkmate. Dad wins.')), await say(B));
  check('scoresheet', (await A.locator('#sheet').innerText()).replace(/\s+/g, ' ').includes('4. Qxf7#'), await A.locator('#sheet').innerText());
  await A.screenshot({ path: SHOTS + '/5-chess-mate.png' });

  // rematch: colours swap
  await B.click('#acts button:has-text("Play again")');
  check('rematch question arrives', await until(async () => (await say(A)).includes('Misha wants to play again')), await say(A));
  await A.click('#say button:has-text("Accept")');
  check('colours swapped', await until(async () => (await say(B)).includes('Your move')) && (await say(A)).includes('Waiting for Misha'), [await say(A), await say(B)]);

  // undo by agreement
  await mv(B, 'e2e4');
  await until(async () => (await say(A)).includes('Your move'));
  await B.click('#acts button:has-text("Undo")');
  check('undo question arrives', await until(async () => (await say(A)).includes('asks to take back')), await say(A));
  await A.click('#say button:has-text("Accept")');
  check('move taken back on both', await until(async () => ((await pieceAt(B, 'e2')) || '').includes('pawn') && (await say(B)).includes('Your move')) && ((await pieceAt(A, 'e2')) || '').includes('pawn'));

  // a third phone only watches
  const W = await phone(browser);
  await W.goto(BASE);
  await W.fill('#playerName', 'Sasha');
  await W.fill('#joinCode', code.toLowerCase());
  await W.click('#joinBtn');
  check('third phone watches', await until(async () => (await say(W)).includes('Watching')), await say(W));
  check('watcher cannot move', await (async () => { await mv(W, 'e2e4'); await wait(200); return ((await pieceAt(W, 'e2')) || '').includes('pawn'); })());

  // connection drops on both relays, a move is made meanwhile, then it catches up
  b1.kick(); b2.kick();
  await mv(B, 'd2d4');
  check('move made while reconnecting still arrives', await until(async () => ((await pieceAt(A, 'd4')) || '').includes('White pawn'), 8000), await pieceAt(A, 'd4'));
  check('watcher catches up too', await until(async () => ((await pieceAt(W, 'd4')) || '').includes('White pawn'), 8000));

  // closing and reopening the page brings the game back
  await A.reload();
  check('reload returns to the game', await until(async () => (await say(A)).includes('Your move')) && ((await pieceAt(A, 'd4')) || '').includes('White pawn'), await say(A).catch(() => ''));
  await mv(A, 'd7d5');
  check('play goes on after reload', await until(async () => ((await pieceAt(B, 'd5')) || '').includes('Black pawn')));

  // draw by agreement, resign
  await B.click('#acts button:has-text("Draw")');
  await until(async () => (await say(A)).includes('offers a draw'));
  await A.click('#say button:has-text("Decline")');
  check('declined draw clears', await until(async () => !(await say(B)).includes('Draw offered')));
  await B.click('#acts button:has-text("Resign")');
  await B.click('#say button:has-text("Yes, resign")');
  check('resignation shown', await until(async () => (await say(A)).includes('Misha resigned. You win.')) && (await say(B)).includes('You resigned. Dad wins.'), [await say(A), await say(B)]);

  // the lobby remembers the game
  await A.click('#backBtn');
  check('lobby lists the game', (await A.locator('#savedList').innerText()).includes(code));
  await A.screenshot({ path: SHOTS + '/6-lobby-saved.png', fullPage: true });

  // ---------- checkers on two phones: compulsory capture ----------
  await A.click('#segGame [data-v="checkers"]');
  await A.click('#segRules [data-v="ru"]');
  await A.click('#segSide [data-v="w"]');
  await A.click('#createBtn');
  const code2 = await A.locator('#inviteCode').innerText();
  await B.goto(BASE + '#g-' + code2);
  check('guest joins checkers straight from the link', await until(async () => (await say(B)).includes('Waiting for Dad')), await say(B).catch(() => ''));
  await until(async () => (await say(A)).includes('Your move'));
  await mv(A, 'c3d4');
  await until(async () => (await say(B)).includes('Your move'));
  await mv(B, 'f6e5');
  check('capture is announced', await until(async () => (await say(A)).includes('You must capture')), await say(A));
  await mv(A, 'e3f4');      // not allowed: a capture is waiting
  check('other moves are refused', ((await pieceAt(A, 'e3')) || '').includes('White man'));
  await A.screenshot({ path: SHOTS + '/7-checkers-must-capture.png' });
  await mv(A, 'd4f6');
  check('captured man leaves both boards', await until(async () => (await pieceAt(B, 'e5')) === 'e5' && ((await pieceAt(B, 'f6')) || '').includes('White man')), await pieceAt(B, 'e5'));
  await A.close(); await B.close(); await W.close();

  check('with the fast road up, the slow road carries only hellos on entering and what was sent while the relays were down', ntfy.posts() <= 30, ntfy.posts());

  // ---------- no WebSockets anywhere: both phones on the slow road ----------
  const startChess = async (host, guest, label) => {
    await host.goto(BASE);
    await host.fill('#playerName', 'Dad');
    await until(async () => (await host.locator('#netText').innerText()).startsWith('Connected'));
    await host.click('#segGame [data-v="chess"]');
    await host.click('#segSide [data-v="w"]');
    await host.click('#createBtn');
    const c = await host.locator('#inviteCode').innerText();
    await guest.goto(BASE);
    await guest.fill('#playerName', 'Misha');
    await until(async () => (await guest.locator('#netText').innerText()).startsWith('Connected'));
    await guest.fill('#joinCode', c);
    await guest.click('#joinBtn');
    check(label + ': guest joins', await until(async () => (await say(guest)).includes('Waiting for Dad')), await say(guest).catch(() => ''));
    check(label + ': host sees guest', await until(async () => (await say(host)).includes('Your move')), await say(host));
    const line = ['e2e4', 'e7e5', 'g1f3', 'b8c6'];
    for (let i = 0; i < line.length; i++) {
      await mv(i % 2 ? guest : host, line[i]);
      check(label + ': move ' + line[i] + ' arrives', await until(async () => ((await pieceAt(i % 2 ? host : guest, line[i].slice(2))) || '').includes(i % 2 ? 'Black' : 'White')));
    }
    return c;
  };
  const S1 = await phone(browser, false, true), S2 = await phone(browser, false, true);
  const c3 = await startChess(S1, S2, 'slow+slow');
  // the host closes the page; a newcomer still gets the position from what the service kept
  await S1.close();
  const S3 = await phone(browser, false, true);
  await S3.goto(BASE);
  await S3.fill('#playerName', 'Sasha');
  await S3.fill('#joinCode', c3);
  await S3.click('#joinBtn');
  check('slow road: a newcomer gets the stored position with nobody else sending', await until(async () => ((await pieceAt(S3, 'c6')) || '').includes('Black knight')), await say(S3).catch(() => ''));
  await S2.close(); await S3.close();

  // ---------- mixed: one phone fast, the other slow, either way round ----------
  let F = await phone(browser), S = await phone(browser, false, true);
  await startChess(F, S, 'fast host + slow guest');
  await F.close(); await S.close();
  F = await phone(browser); S = await phone(browser, false, true);
  await startChess(S, F, 'slow host + fast guest');
  await F.close(); await S.close();

  // ---------- whole random games through the screen, on one phone ----------
  const L = await phone(browser);
  await L.goto(BASE);
  const playThrough = async (label, R, pick, variant, seed) => {
    let s = seed;
    const rnd = n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; };
    await L.click(`#segGame [data-v="${pick}"]`);
    if (variant) await L.click(`#segRules [data-v="${variant}"]`);
    await L.evaluate(() => localStorage.removeItem('cb.local'));
    await L.click('#localBtn');
    let pos = R.start(variant), keys = [R.key(pos)];
    const list = [];
    let multi = 0, promos = 0, shot = false;
    while (!R.status(pos, keys).over && list.length < 400) {
      const legal = R.moves(pos);
      // prefer long captures and promotions so the awkward cases get exercised
      const long = legal.filter(m => m.path.length > 2 || m.promo);
      const m = long.length ? long[rnd(long.length)] : legal[rnd(legal.length)];
      if (m.path.length > 2) multi++;
      for (let i = 0; i < m.path.length; i++) {
        await L.click(`#board [data-sq="${m.path[i]}"]`);
        if (m.path.length > 3 && i === 2 && !shot) { shot = true; await L.screenshot({ path: SHOTS + '/8-checkers-midcapture.png' }); }
      }
      if (m.promo) { promos++; await L.click(`#promoRow button[aria-label="${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[m.promo]}"]`); }
      list.push(R.str(m));
      pos = R.play(pos, m); keys.push(R.key(pos));
    }
    const stored = await L.evaluate(() => JSON.parse(localStorage.getItem('cb.local')).moves);
    const st = R.status(pos, keys);
    check(`${label}: ${list.length} moves through the screen match the rules (${multi} multi-captures, ${promos} promotions), ended: ${st.over ? st.reason : 'cut off'}`, JSON.stringify(stored) === JSON.stringify(list), { got: stored.length, want: list.length, first: stored.findIndex((x, i) => x !== list[i]) });
    const text = await say(L);
    check(`${label}: result line`, !st.over || /wins|Draw|Checkmate/.test(text), text);
    await L.screenshot({ path: SHOTS + `/9-${label.replace(/\W+/g, '-')}.png` });
    await L.click('#backBtn');
  };
  await playThrough('chess a', C, 'chess', null, 7);
  await playThrough('chess b', C, 'chess', null, 2024);
  await playThrough('checkers russian', K, 'checkers', 'ru', 5);
  await playThrough('checkers russian b', K, 'checkers', 'ru', 99);
  await playThrough('checkers american', K, 'checkers', 'us', 11);
  await L.close();

  await browser.close(); srv.close(); ntfy.close(); await b1.close(); await b2.close();
  console.log(failed ? `\n${failed} FAILED` : '\nall screen checks passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

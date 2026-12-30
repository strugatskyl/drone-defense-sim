const startBroker = require('./broker.js');
const GameLink = require('../link.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b1 = await startBroker(9101), b2 = await startBroker(9102);
  const urls = ['ws://127.0.0.1:9101/mqtt', 'ws://127.0.0.1:9102/mqtt'];
  const log = { a: [], b: [] };
  const mk = n => GameLink.create({ status: on => log[n].push('status:' + on), state: s => log[n].push('state:' + s.v), hello: h => log[n].push('hello:' + h.id) }, urls);
  const A = mk('a'), B = mk('b');
  A.start(); A.open('TEST1'); await wait(400);
  console.log('A online', A.online(), log.a);
  const big = { v: 1, pad: 'x'.repeat(5000), uni: 'Миша ♞' };
  console.log('A sendState', A.sendState(big)); await wait(200);
  B.start(); B.open('TEST1'); await wait(500);
  console.log('B got retained state (twice: one per relay)?', log.b);
  B.sendHello({ id: 'bee' }); await wait(200);
  console.log('A heard hello?', log.a.filter(x => x.startsWith('hello')));
  // one relay dies: still online through the other
  await b1.close(); await wait(300);
  console.log('after relay 1 down: A online', A.online(), 'B online', B.online());
  A.sendState({ v: 2 }); await wait(200);
  console.log('B states', log.b.filter(x => x.startsWith('state')));
  // other room's traffic is ignored
  const Cc = mk('a'); Cc.start(); Cc.open('OTHER'); await wait(300); Cc.sendState({ v: 99 }); await wait(200);
  console.log('B never saw v99:', !log.b.includes('state:99'));
  // relay 2 kicks everyone: clients reconnect on their own and get the retained state again
  log.b.length = 0; b2.kick(); await wait(2500);
  console.log('after kick, B', log.b, 'online', B.online());
  A.stop(); B.stop(); Cc.stop(); await b2.close();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

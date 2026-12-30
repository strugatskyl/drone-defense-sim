// Local stand-in for the public relays, for tests only.
const http = require('http');
const ws = require('ws');
module.exports = async function startBroker(port) {
  const mod = require('aedes');
  const make = mod.createBroker || mod.Aedes?.createBroker;
  const broker = make ? await make() : (typeof mod === 'function' ? mod() : new mod.Aedes());
  const server = http.createServer();
  const wss = new ws.WebSocketServer({ server });
  wss.on('connection', (sock, req) => broker.handle(ws.createWebSocketStream(sock), req));
  await new Promise(r => server.listen(port, r));
  return { broker, close: () => new Promise(r => { wss.clients.forEach(c => c.terminate()); broker.close(() => server.close(r)); }), kick: () => wss.clients.forEach(c => c.terminate()) };
};

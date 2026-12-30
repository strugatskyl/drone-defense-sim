// Local stand-in for ntfy.sh, for tests only: POST /topic publishes, GET /topic/sse listens.
const http = require('http');
module.exports = port => new Promise(res => {
  const last = {}, subs = {};
  let n = 0, posts = 0;
  const srv = http.createServer((req, rsp) => {
    const u = new URL(req.url, 'http://x'), parts = u.pathname.split('/').filter(Boolean);
    const cors = { 'access-control-allow-origin': '*' };
    if (u.pathname === '/v1/health') { rsp.writeHead(200, cors); rsp.end('{"healthy":true}'); return; }
    const publish = body => {
      posts++;
      const m = { id: 'm' + (++n), time: Math.floor(Date.now() / 1000), event: 'message', topic: parts[0], message: body };
      last[parts[0]] = m;
      (subs[parts[0]] || []).forEach(s => s.write('data: ' + JSON.stringify(m) + '\n\n'));
      rsp.writeHead(200, cors); rsp.end(JSON.stringify(m));
    };
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'publish') { publish(u.searchParams.get('message') || ''); return; }
    if (req.method === 'POST' && parts.length === 1) {
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => publish(body));
      return;
    }
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'sse') {
      const t = parts[0];
      rsp.writeHead(200, Object.assign({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, cors));
      rsp.write('event: open\ndata: ' + JSON.stringify({ id: 'o' + (++n), event: 'open', topic: t }) + '\n\n');
      if (u.searchParams.get('since') === 'latest' && last[t]) rsp.write('data: ' + JSON.stringify(last[t]) + '\n\n');
      (subs[t] = subs[t] || []).push(rsp);
      req.on('close', () => { subs[t] = subs[t].filter(x => x !== rsp); });
      return;
    }
    rsp.writeHead(404, cors); rsp.end();
  });
  srv.listen(port, '127.0.0.1', () => res({ close: () => { Object.values(subs).flat().forEach(s => s.destroy()); srv.close(); }, posts: () => posts }));
});

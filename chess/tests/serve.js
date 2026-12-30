// Static server for tests: serves the game folder, plus local copies of the two fonts.
const http = require('http'), fs = require('fs'), path = require('path');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
module.exports = port => new Promise(res => {
  const srv = http.createServer((req, rsp) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = p.startsWith('/fonts/') ? path.join(__dirname, 'node_modules/@fontsource', p.slice(7)) : path.join(__dirname, '..', p);
    fs.readFile(file, (e, data) => {
      if (e) { rsp.writeHead(404); rsp.end('no'); return; }
      rsp.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      rsp.end(data);
    });
  });
  srv.listen(port, '127.0.0.1', () => res(srv));
});
module.exports.fontCss = `/* local fonts */
@font-face{font-family:"Big Shoulders Display";font-weight:700;src:url(http://127.0.0.1:8100/fonts/big-shoulders-display/files/big-shoulders-display-latin-700-normal.woff2) format("woff2")}
@font-face{font-family:"Big Shoulders Display";font-weight:900;src:url(http://127.0.0.1:8100/fonts/big-shoulders-display/files/big-shoulders-display-latin-900-normal.woff2) format("woff2")}
@font-face{font-family:"Atkinson Hyperlegible";font-weight:400;src:url(http://127.0.0.1:8100/fonts/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2) format("woff2")}
@font-face{font-family:"Atkinson Hyperlegible";font-weight:700;src:url(http://127.0.0.1:8100/fonts/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2) format("woff2")}`;

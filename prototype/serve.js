'use strict';
/*
 * Local prototype server for Outcomes Compass.
 *
 * Serves the exact Forge Custom UI bundle (app/static/compass) over HTTP so
 * the app can be run, screenshotted and demoed locally before deployment:
 *
 *   node prototype/serve.js        # http://localhost:3000
 *
 * The Forge app itself serves the same files inside Confluence/Jira; the
 * only difference locally is that data loads from the bundled extract over
 * HTTP instead of through the Forge bridge, and Jira issue creation is
 * preview-only (see the Actions view note).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'app', 'static', 'compass');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found: ' + urlPath); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => console.log('Outcomes Compass prototype at http://localhost:' + PORT));

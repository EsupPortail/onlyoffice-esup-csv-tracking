const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const manifest = require('../../plugin/config.json');

const pluginDir = path.resolve(__dirname, '../../plugin');
const editor = 'http://127.0.0.1:18080';
const origin = 'http://127.0.0.1:18081';
const token = 'demo-token';
const exportUrl = 'https://127.0.0.1:18082/payments.csv';
const header = 'ID,Label,Cents\n';
const snapshots = [
  header + '0001,Dues,1250\n0002,Workshop,2000\n',
  header + '0003,Dues,750\n0002,Workshop,2500\n0001,Dues,1250\n',
];

function listen(server, port, hostname) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, hostname, resolve);
  });
}

async function startHost() {
  let snapshot = 0;
  const certDir = await fs.mkdtemp(path.join(os.tmpdir(), 'csv-tracking-tls-'));
  let tls;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
      '-keyout', 'key.pem', '-out', 'cert.pem'], { cwd: certDir, stdio: 'ignore' });
    tls = {
      key: await fs.readFile(path.join(certDir, 'key.pem')),
      cert: await fs.readFile(path.join(certDir, 'cert.pem')),
    };
  } finally {
    await fs.rm(certDir, { recursive: true, force: true });
  }
  const exportServer = https.createServer(tls, (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
    if (req.url !== '/payments.csv') return res.writeHead(404).end();
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end();
    res.writeHead(200, { 'Content-Type': 'text/csv' }).end(snapshots[snapshot]);
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (url.pathname === '/') {
      const config = {
        width: '100%', height: '100%', documentType: 'cell',
        document: {
          fileType: 'xlsx', key: randomUUID(), title: 'Payment tracking.xlsx',
          url: 'http://host.docker.internal:18081/blank.xlsx',
        },
        editorConfig: {
          lang: 'en', mode: 'edit',
          customization: { features: { featuresTips: false }, autosave: false },
          plugins: { autostart: [manifest.guid], pluginsData: [origin + '/plugin/config.json'] },
        },
      };
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html>
<html lang="en"><title>CSV Tracking tutorial</title>
<style>
* { box-sizing: border-box }
body { margin: 0; height: 100vh; display: flex; flex-direction: column; background: #101826 }
main { flex: 1; min-height: 0 }
#caption { flex: 0 0 86px; display: grid; place-items: center; padding: 8px 90px; color: white;
           font: 600 23px/1.35 Arial, sans-serif; text-align: center }
#caption[hidden] { display: none }
</style>
<main><div id="editor"></div></main><div id="caption" hidden></div>
<script src="${editor}/web-apps/apps/api/documents/api.js"></script>
<script>new DocsAPI.DocEditor('editor', ${JSON.stringify(config)})</script>`);
    }
    const filename = url.pathname === '/blank.xlsx' ? path.join(__dirname, 'blank.xlsx')
      : url.pathname.startsWith('/plugin/') ? path.resolve(pluginDir, url.pathname.slice(8)) : '';
    if (filename && (filename === path.join(__dirname, 'blank.xlsx') || filename.startsWith(pluginDir + path.sep))) {
      const types = { '.json': 'application/json', '.html': 'text/html', '.js': 'text/javascript',
        '.css': 'text/css', '.png': 'image/png', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
      try {
        const data = await fs.readFile(filename);
        return res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'application/octet-stream' }).end(data);
      } catch (error) {
        if (error.code !== 'ENOENT') return res.writeHead(500).end();
      }
    }
    res.writeHead(404).end();
  });
  await listen(exportServer, 18082, '127.0.0.1');
  try {
    await listen(server, 18081, '0.0.0.0');
  } catch (error) {
    exportServer.close();
    throw error;
  }
  return {
    advance() { snapshot = 1; },
    async close() {
      await Promise.all([server, exportServer].map(service =>
        new Promise(resolve => {
          service.close(resolve);
          service.closeAllConnections();
        })));
    },
  };
}
module.exports = { startHost, origin, token, exportUrl };

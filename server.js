'use strict';

const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const UUID = (process.env.UUID || '').trim().toLowerCase();
const WS_PATH = process.env.WS_PATH || '/ws';

// Domains are filled in after Railway generates them, e.g.
// DOMAIN_US=xxx.up.railway.app DOMAIN_SG=yyy.up.railway.app DOMAIN_JP=zzz.go.altare.global
// The same UUID and all domains are set on every service, so /sub
// returns the same subscription from any service.
const NODES = [
  { domain: (process.env.DOMAIN_US || '').trim(), remark: '美国加利福尼亚机房' },
  { domain: (process.env.DOMAIN_SG || '').trim(), remark: '新加坡机房' },
  { domain: (process.env.DOMAIN_JP || '').trim(), remark: '日本东京机房' },
];

function uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
  return Buffer.from(hex, 'hex');
}

const UUID_BYTES = uuidToBytes(UUID);

function subscriptionBody() {
  const lines = NODES.filter((n) => n.domain && UUID).map((n) => {
    const params = new URLSearchParams({
      encryption: 'none',
      security: 'tls',
      type: 'ws',
      host: n.domain,
      path: WS_PATH,
      sni: n.domain,
    });
    return `vless://${UUID}@${n.domain}:443?${params.toString()}#${encodeURIComponent(n.remark)}`;
  });
  return Buffer.from(lines.join('\n'), 'utf8').toString('base64');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  if (url.pathname === '/sub') {
    const body = subscriptionBody();
    if (!body) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not configured: set UUID, DOMAIN_US, DOMAIN_SG and DOMAIN_JP');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(body);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== WS_PATH) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

// Minimal VLESS (TCP) over WebSocket relay.
// Request: version(1) uuid(16) addonsLen(1) addons command(1)
//          port(2, BE) addrType(1) address payload...
// Response header: version(1) addonsLen(1)=0, then relayed bytes.
wss.on('connection', (ws) => {
  if (!UUID_BYTES) {
    ws.close(1011, 'UUID not configured');
    return;
  }

  let headerParsed = false;
  let buffered = Buffer.alloc(0);
  let upstream = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (upstream) upstream.destroy();
    try { ws.close(); } catch (_) {}
  };

  ws.on('message', (data) => {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (headerParsed) {
      if (upstream && upstream.writable) upstream.write(chunk);
      return;
    }

    buffered = Buffer.concat([buffered, chunk]);
    // Need at least version+uuid+addonsLen
    if (buffered.length < 18) return;

    const version = buffered[0];
    const uuid = buffered.subarray(1, 17);
    if (!crypto.timingSafeEqual(uuid, UUID_BYTES)) {
      cleanup();
      return;
    }

    const addonsLen = buffered[17];
    const headerMin = 18 + addonsLen + 1 + 2 + 1;
    if (buffered.length < headerMin) return;

    let offset = 18 + addonsLen;
    const command = buffered[offset]; offset += 1;
    if (command !== 1) { // TCP only
      cleanup();
      return;
    }
    const port = buffered.readUInt16BE(offset); offset += 2;
    const addrType = buffered[offset]; offset += 1;

    let host;
    if (addrType === 1) { // IPv4
      if (buffered.length < offset + 4) return;
      host = [...buffered.subarray(offset, offset + 4)].join('.');
      offset += 4;
    } else if (addrType === 2) { // domain
      if (buffered.length < offset + 1) return;
      const len = buffered[offset]; offset += 1;
      if (buffered.length < offset + len) return;
      host = buffered.subarray(offset, offset + len).toString('utf8');
      offset += len;
    } else if (addrType === 3) { // IPv6
      if (buffered.length < offset + 16) return;
      const parts = [];
      for (let i = 0; i < 16; i += 2) {
        parts.push(buffered.readUInt16BE(offset + i).toString(16));
      }
      host = parts.join(':');
      offset += 16;
    } else {
      cleanup();
      return;
    }

    headerParsed = true;
    const firstPayload = buffered.subarray(offset);
    buffered = Buffer.alloc(0);

    upstream = net.connect(port, host, () => {
      if (ws.readyState === ws.OPEN) {
        ws.send(Buffer.from([version, 0]));
      }
      if (firstPayload.length) upstream.write(firstPayload);
    });
    upstream.on('data', (d) => {
      if (ws.readyState === ws.OPEN) ws.send(d);
    });
    upstream.on('error', cleanup);
    upstream.on('close', cleanup);
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`listening on ${PORT}, ws path ${WS_PATH}, uuid configured: ${Boolean(UUID_BYTES)}`);
});

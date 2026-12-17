'use strict';

const { spawn } = require('child_process');
const net = require('net');
const WebSocket = require('ws');

const UUID = '11111111-2222-4333-8444-555555555555';
const PORT = 18080;

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
  console.log('ok -', msg);
}

async function main() {
  const echo = net.createServer((socket) => socket.pipe(socket));
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = echo.address().port;

  const child = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      UUID,
      DOMAIN_US: 'us-example.up.railway.app',
      DOMAIN_SG: 'sg-example.up.railway.app',
      DOMAIN_JP: 'jp-example.go.altare.global',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(d));

  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('server start timeout')), 5000);
      child.stdout.on('data', (d) => {
        if (String(d).includes('listening')) { clearTimeout(t); resolve(); }
      });
    });

    const root = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
    assert(root === 'ok', 'GET / returns ok');

    const subB64 = await (await fetch(`http://127.0.0.1:${PORT}/sub`)).text();
    const sub = Buffer.from(subB64, 'base64').toString('utf8');
    const lines = sub.trim().split('\n');
    assert(lines.length === 3, '/sub decodes to 3 nodes');
    assert(decodeURIComponent(lines[0].split('#')[1]) === '美国加利福尼亚机房', 'node 1 remark');
    assert(decodeURIComponent(lines[1].split('#')[1]) === '新加坡机房', 'node 2 remark');
    assert(decodeURIComponent(lines[2].split('#')[1]) === '日本东京机房', 'node 3 remark');
    assert(lines.every((l) => l.startsWith(`vless://${UUID}@`) && l.includes('type=ws') && l.includes('path=%2Fws')), 'vless ws links');
    console.log(sub);

    // VLESS over WS to the echo server
    const reply = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      const t = setTimeout(() => reject(new Error('ws timeout')), 5000);
      ws.on('open', () => {
        const uuidBytes = Buffer.from(UUID.replace(/-/g, ''), 'hex');
        const header = Buffer.concat([
          Buffer.from([0]), uuidBytes, Buffer.from([0, 1]),
          Buffer.from([(echoPort >> 8) & 0xff, echoPort & 0xff]),
          Buffer.from([1, 127, 0, 0, 1]),
          Buffer.from('ping'),
        ]);
        ws.send(header);
      });
      let got = Buffer.alloc(0);
      ws.on('message', (data) => {
        got = Buffer.concat([got, Buffer.from(data)]);
        if (got.length >= 6) {
          clearTimeout(t);
          ws.close();
          resolve(got);
        }
      });
      ws.on('error', reject);
    });
    assert(reply[0] === 0 && reply[1] === 0, 'vless response header');
    assert(reply.subarray(2).toString() === 'ping', 'vless relay echoes payload');

    console.log('ALL TESTS PASSED');
  } finally {
    child.kill();
    echo.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

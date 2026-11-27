'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createCompanionApp } = require('../index');

test('Companion theater-avr endpoints pair, redact token from /api/v1/config, list rooms, and broker single-use PINs', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-comp-theater-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));

  const fakeAvrToken = 'avr-tok-super-secret-0123456789abcdef';
  const fakeAvrServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url === '/api/v1/pair/claim') {
        const parsed = JSON.parse(raw || '{}');
        if (parsed.pin !== '123456') {
          res.statusCode = 401;
          return res.end(JSON.stringify({ error_code: 'auth_invalid', message: 'Invalid PIN' }));
        }
        return res.end(JSON.stringify({
          avr_token: fakeAvrToken,
          server_id: 'avr-1122334455667788',
          client_id: parsed.client_id,
          protocol_version: 1,
        }));
      }
      if (req.method === 'GET' && req.url === '/api/v1/info') {
        assert.equal(req.headers.authorization, `Bearer ${fakeAvrToken}`);
        return res.end(JSON.stringify({
          server_id: 'avr-1122334455667788',
          server_name: 'Living Room Theater',
          layout: '5.1',
          software_version: '0.1.0',
        }));
      }
      if (req.method === 'POST' && req.url === '/api/v1/pair/pin') {
        assert.equal(req.headers.authorization, `Bearer ${fakeAvrToken}`);
        return res.end(JSON.stringify({
          pin: '654321',
          qr_uri: 'spatialfin-avr://pair?host=127.0.0.1&port=1986&id=avr-1122334455667788&pin=654321&tls=0',
          expires_at_s: Math.floor(Date.now() / 1000) + 120,
        }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => fakeAvrServer.listen(0, '127.0.0.1', r));
  t.after(() => fakeAvrServer.close());
  const avrPort = fakeAvrServer.address().port;

  const companion = createCompanionApp({
    rootDir,
    port: 0,
    bindHost: '127.0.0.1',
    enableBackgroundTasks: false,
    enableMdns: false,
    allowLoopbackUpstreams: true,
    adminPassword: 'test-admin-password-1234',
  });
  await companion.start();
  t.after(() => companion.close());
  const baseUrl = `http://127.0.0.1:${companion.server.address().port}`;
  const setupToken = companion.getConfig().setup_token;

  // Admin login
  const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Companion-Admin': '1' },
    body: JSON.stringify({ password: 'test-admin-password-1234' }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];

  // Pair room via admin endpoint
  const pairRes = await fetch(`${baseUrl}/api/admin/theater-avr/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Companion-Admin': '1', Cookie: cookie },
    body: JSON.stringify({ host: '127.0.0.1', port: avrPort, use_tls: false, pin: '123456' }),
  });
  assert.equal(pairRes.status, 200);
  const pairJson = await pairRes.json();
  assert.equal(pairJson.room.server_id, 'avr-1122334455667788');
  assert.equal(pairJson.room.name, 'Living Room Theater');
  assert.equal(pairJson.room.companion_paired, true);
  assert.equal(pairJson.room.avr_token, undefined);

  // /api/v1/config must never leak Companion's avr_token
  const cfgRes = await fetch(`${baseUrl}/api/v1/config`, {
    headers: { 'X-Setup-Token': setupToken },
  });
  assert.equal(cfgRes.status, 200);
  const cfgText = await cfgRes.text();
  assert.ok(!cfgText.includes(fakeAvrToken), 'avr_token must never appear in /api/v1/config');

  // Headset room discovery
  const roomsRes = await fetch(`${baseUrl}/api/theater-avr/rooms`, {
    headers: { 'X-Setup-Token': setupToken },
  });
  assert.equal(roomsRes.status, 200);
  const rooms = await roomsRes.json();
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].server_id, 'avr-1122334455667788');
  assert.equal(rooms[0].companion_paired, true);
  assert.equal(rooms[0].avr_token, undefined);

  // Headset zero-touch PIN minting
  const pinRes = await fetch(`${baseUrl}/api/theater-avr/rooms/avr-1122334455667788/pair-pin`, {
    method: 'POST',
    headers: { 'X-Setup-Token': setupToken },
  });
  assert.equal(pinRes.status, 200);
  const pinJson = await pinRes.json();
  assert.equal(pinJson.pin, '654321');
  assert.equal(pinJson.port, avrPort);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCompanionApp } = require('../index');

test('Admin config, device-preferences, and import validate App Lock policy bounds 1..10 and null sentinels', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-comp-sec-val-'));
  const companion = createCompanionApp({
    rootDir: tmpDir,
    port: 0,
    enableBackgroundTasks: false,
    enableMdns: false,
  });

  await companion.start();

  try {
    const port = companion.server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    async function nextHeaders() {
      const cfg = await (await fetch(`${baseUrl}/api/admin/config`)).json();
      return {
        'Content-Type': 'application/json',
        'X-Companion-Admin': '1',
        'If-Match': `"${cfg.configVersion}"`,
      };
    }

    // 1. Valid global presets & legacy 2 accepted; non-allowlisted pref_app_lock_* silently stripped
    for (const validAttempts of [2, 3, 5, 8, 10, '5', '10']) {
      const res = await fetch(`${baseUrl}/api/admin/config`, {
        method: 'POST',
        headers: await nextHeaders(),
        body: JSON.stringify({
          globalPreferences: {
            pref_app_lock_wipe_on_fail: 'true',
            pref_app_lock_max_attempts: validAttempts,
            pref_app_lock_duress_pin_hash: 'must-be-stripped',
          },
        }),
      });
      assert.equal(res.status, 200, `Expected 200 for ${JSON.stringify(validAttempts)}`);
    }
    const cfgAfter = await (await fetch(`${baseUrl}/api/admin/config`)).json();
    assert.equal(cfgAfter.globalPreferences.pref_app_lock_max_attempts, '10');
    assert.equal(cfgAfter.globalPreferences.pref_app_lock_duress_pin_hash, undefined);

    // 2. Null deletion sentinels accepted on global and per-device endpoints
    const clearGlobal = await fetch(`${baseUrl}/api/admin/config`, {
      method: 'POST',
      headers: await nextHeaders(),
      body: JSON.stringify({
        globalPreferences: {
          pref_app_lock_wipe_on_fail: null,
          pref_app_lock_max_attempts: null,
        },
      }),
    });
    assert.equal(clearGlobal.status, 200);

    const setDev = await fetch(`${baseUrl}/api/admin/device-preferences/dev-pixel`, {
      method: 'PUT',
      headers: await nextHeaders(),
      body: JSON.stringify({
        pref_app_lock_wipe_on_fail: true,
        pref_app_lock_max_attempts: 8,
      }),
    });
    assert.equal(setDev.status, 200);

    const clearDev = await fetch(`${baseUrl}/api/admin/device-preferences/dev-pixel`, {
      method: 'PUT',
      headers: await nextHeaders(),
      body: JSON.stringify({
        pref_app_lock_wipe_on_fail: null,
        pref_app_lock_max_attempts: null,
      }),
    });
    assert.equal(clearDev.status, 200);

    // 3. Invalid bounds rejected with HTTP 400 invalid_request across all 3 endpoints & user prefs
    const invalidValues = [0, -1, 11, 3.5, '0', '11', '3.5', ' 5 ', true, false, 'abc'];
    const headers = await nextHeaders();
    for (const bad of invalidValues) {
      const rGlobal = await fetch(`${baseUrl}/api/admin/config`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ globalPreferences: { pref_app_lock_max_attempts: bad } }),
      });
      assert.equal(rGlobal.status, 400, `Expected 400 global for ${JSON.stringify(bad)}`);
      assert.equal((await rGlobal.json()).error_code, 'invalid_request');

      const rDev = await fetch(`${baseUrl}/api/admin/device-preferences/dev-pixel`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ pref_app_lock_max_attempts: bad }),
      });
      assert.equal(rDev.status, 400, `Expected 400 device for ${JSON.stringify(bad)}`);

      const rUser = await fetch(`${baseUrl}/api/admin/config`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          servers: [
            {
              id: 'srv-1',
              addresses: ['http://192.168.1.50:8096'],
              users: [{ id: 'u1', username: 'alice', preferences: { pref_app_lock_max_attempts: bad } }],
            },
          ],
        }),
      });
      assert.equal(rUser.status, 400, `Expected 400 user pref for ${JSON.stringify(bad)}`);

      const rImport = await fetch(`${baseUrl}/api/admin/config/import`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          globalPreferences: { pref_app_lock_max_attempts: bad },
        }),
      });
      assert.equal(rImport.status, 400, `Expected 400 import for ${JSON.stringify(bad)}`);
    }

    // 4. Valid import with legacy value 2 succeeds
    const okImport = await fetch(`${baseUrl}/api/admin/config/import`, {
      method: 'POST',
      headers: await nextHeaders(),
      body: JSON.stringify({
        globalPreferences: {
          pref_app_lock_wipe_on_fail: 'true',
          pref_app_lock_max_attempts: '2',
        },
      }),
    });
    assert.equal(okImport.status, 200);
  } finally {
    await companion.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

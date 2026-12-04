'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let clipboardModulePromise;
function loadClipboardModule() {
  if (!clipboardModulePromise) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'client', 'src', 'clipboard.js'), 'utf8');
    const dataUrl = `data:text/javascript;base64,${Buffer.from(src, 'utf8').toString('base64')}`;
    clipboardModulePromise = import(dataUrl);
  }
  return clipboardModulePromise;
}

function withMockGlobals(overrides, fn) {
  const saved = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    const desc = Object.getOwnPropertyDescriptor(globalThis, key);
    saved.set(key, desc);
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
  const restore = () => {
    for (const [key, desc] of saved.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete globalThis[key];
      }
    }
  };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

function createFakeDocument({ execResult = true } = {}) {
  const calls = [];
  let focusRestored = false;
  const prevFocus = {
    focus(opts) {
      focusRestored = true;
      calls.push(['prevFocus.focus', opts]);
    },
  };
  let appendedField = null;
  const fakeDoc = {
    activeElement: prevFocus,
    body: {
      append(el) {
        appendedField = el;
        calls.push(['body.append', el.value]);
      },
    },
    createElement(tag) {
      assert.equal(tag, 'textarea');
      return {
        value: '',
        attrs: {},
        style: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        focus(opts) {
          calls.push(['field.focus', opts]);
        },
        select() {
          calls.push(['field.select']);
        },
        setSelectionRange(start, end) {
          calls.push(['field.setSelectionRange', start, end]);
        },
        remove() {
          calls.push(['field.remove']);
        },
      };
    },
    execCommand(cmd) {
      calls.push(['execCommand', cmd, appendedField?.value]);
      return execResult;
    },
    get calls() {
      return calls;
    },
    get focusRestored() {
      return focusRestored;
    },
  };
  return fakeDoc;
}

test('copyTextToClipboard uses navigator.clipboard.writeText in a secure context', async () => {
  const { copyTextToClipboard } = await loadClipboardModule();
  let written = null;
  const fakeDoc = createFakeDocument();

  await withMockGlobals(
    {
      window: { isSecureContext: true },
      navigator: {
        clipboard: {
          async writeText(val) {
            written = val;
          },
        },
      },
      document: fakeDoc,
    },
    async () => {
      const ok = await copyTextToClipboard('sf-setup-token-123');
      assert.equal(ok, true);
      assert.equal(written, 'sf-setup-token-123');
      assert.equal(fakeDoc.calls.length, 0);
    }
  );
});

test('copyTextToClipboard falls back synchronously to execCommand on HTTP LAN origins without navigator.clipboard', async () => {
  const { copyTextToClipboard } = await loadClipboardModule();
  const fakeDoc = createFakeDocument({ execResult: true });

  await withMockGlobals(
    {
      window: { isSecureContext: false },
      navigator: {},
      document: fakeDoc,
    },
    async () => {
      const ok = await copyTextToClipboard('sf-setup-lan-token');
      assert.equal(ok, true);
      assert.equal(fakeDoc.focusRestored, true);
      assert.ok(fakeDoc.calls.some((c) => c[0] === 'execCommand' && c[1] === 'copy' && c[2] === 'sf-setup-lan-token'));
      assert.ok(fakeDoc.calls.some((c) => c[0] === 'field.remove'));
    }
  );
});

test('copyTextToClipboard falls back to execCommand when navigator.clipboard.writeText rejects', async () => {
  const { copyTextToClipboard } = await loadClipboardModule();
  const fakeDoc = createFakeDocument({ execResult: true });

  await withMockGlobals(
    {
      window: { isSecureContext: true },
      navigator: {
        clipboard: {
          async writeText() {
            throw new Error('Permission denied');
          },
        },
      },
      document: fakeDoc,
    },
    async () => {
      const ok = await copyTextToClipboard('sf-setup-fallback');
      assert.equal(ok, true);
      assert.ok(fakeDoc.calls.some((c) => c[0] === 'execCommand' && c[1] === 'copy' && c[2] === 'sf-setup-fallback'));
    }
  );
});

test('copyTextToClipboard returns false for empty input', async () => {
  const { copyTextToClipboard } = await loadClipboardModule();
  assert.equal(await copyTextToClipboard(''), false);
});

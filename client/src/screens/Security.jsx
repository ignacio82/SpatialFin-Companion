import { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import Toggle from '../components/Toggle.jsx';
import Modal from '../components/Modal.jsx';
import { api } from '../api.js';
import { useWebSocketEvent } from '../ws.js';
import { ago } from '../format.js';

const KEYS = {
  wipe: 'pref_app_lock_wipe_on_fail',
  attempts: 'pref_app_lock_max_attempts',
};

const ATTEMPT_PRESETS = [3, 5, 8, 10];
const DEFAULT_ATTEMPTS = 5;

function hasPolicy(map) {
  return Boolean(map && (map[KEYS.wipe] !== undefined || map[KEYS.attempts] !== undefined));
}

function parseAttempts(raw, fallback = DEFAULT_ATTEMPTS) {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= 10) return n;
  return fallback;
}

function isLegacyAttempts(value) {
  return Number.isInteger(value) && value >= 1 && value < ATTEMPT_PRESETS[0];
}

function formatLegacyLabel(value) {
  return value === 1 ? '1 attempt (legacy)' : `${value} attempts (legacy)`;
}

function AttemptSelect({ id, value, disabled, onChange }) {
  const numericValue = parseAttempts(value, DEFAULT_ATTEMPTS);
  const showLegacy = isLegacyAttempts(numericValue);
  return (
    <select
      id={id}
      className="input"
      value={String(numericValue)}
      onChange={(e) => onChange(parseAttempts(e.target.value, DEFAULT_ATTEMPTS))}
      style={{ width: 170 }}
      disabled={disabled}
    >
      {showLegacy && (
        <option value={String(numericValue)}>{formatLegacyLabel(numericValue)}</option>
      )}
      {ATTEMPT_PRESETS.map((preset) => (
        <option key={preset} value={String(preset)}>
          {preset} attempts{preset === DEFAULT_ATTEMPTS ? ' (default)' : ''}
        </option>
      ))}
    </select>
  );
}

export default function Security({ config, reloadConfig, onToast }) {
  const gp = config?.globalPreferences || {};
  const [baseGlobalPrefs, setBaseGlobalPrefs] = useState(() => ({ ...gp }));
  const [draftBaseVersion, setDraftBaseVersion] = useState(() => config?.configVersion ?? null);
  const [enforced, setEnforced] = useState(() => hasPolicy(gp));
  const [wipe, setWipe] = useState(() => gp[KEYS.wipe] === 'true');
  const [attempts, setAttempts] = useState(() => parseAttempts(gp[KEYS.attempts], DEFAULT_ATTEMPTS));
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [devices, setDevices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [editingDevice, setEditingDevice] = useState(null);

  useEffect(() => {
    if (!dirty) {
      const nextGp = config?.globalPreferences || {};
      setBaseGlobalPrefs({ ...nextGp });
      setDraftBaseVersion(config?.configVersion ?? null);
      setEnforced(hasPolicy(nextGp));
      setWipe(nextGp[KEYS.wipe] === 'true');
      setAttempts(parseAttempts(nextGp[KEYS.attempts], DEFAULT_ATTEMPTS));
    }
  }, [config, dirty]);

  useEffect(() => { reloadDevices(); }, []);
  useWebSocketEvent('config_changed', () => reloadDevices());

  async function reloadDevices() {
    try {
      const data = await api.deviceLogs();
      const list = Array.isArray(data?.devices) ? data.devices : (Array.isArray(data) ? data : []);
      setDevices(list);
    } catch (_) {}
  }

  async function reloadLatest() {
    setConflict(false);
    const latest = await reloadConfig?.();
    const nextGp = (latest || config)?.globalPreferences || {};
    setBaseGlobalPrefs({ ...nextGp });
    setDraftBaseVersion((latest || config)?.configVersion ?? null);
    setEnforced(hasPolicy(nextGp));
    setWipe(nextGp[KEYS.wipe] === 'true');
    setAttempts(parseAttempts(nextGp[KEYS.attempts], DEFAULT_ATTEMPTS));
    setDirty(false);
  }

  async function save() {
    setBusy(true);
    setConflict(false);
    try {
      const nextPrefs = { ...baseGlobalPrefs };
      if (enforced) {
        nextPrefs[KEYS.wipe] = wipe ? 'true' : 'false';
        nextPrefs[KEYS.attempts] = String(parseAttempts(attempts, DEFAULT_ATTEMPTS));
      } else {
        nextPrefs[KEYS.wipe] = null;
        nextPrefs[KEYS.attempts] = null;
      }
      await api.setConfig({ globalPreferences: nextPrefs }, draftBaseVersion);
      setDirty(false);
      await reloadConfig?.();
      onToast?.('Security policy saved · pushing to enrolled devices', 'success');
    } catch (e) {
      if (e?.status === 409) {
        setConflict(true);
        onToast?.('Configuration changed in another session — reload latest', 'warning');
      } else {
        onToast?.('Save failed: ' + e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveDeviceOverride(deviceId, override) {
    setBusy(true);
    setConflict(false);
    try {
      if (!override.enforced) {
        await api.setDevicePrefs(
          deviceId,
          { [KEYS.wipe]: null, [KEYS.attempts]: null },
          override.baseVersion ?? config?.configVersion
        );
        onToast?.('Override cleared · device inherits global policy', 'success');
      } else {
        const body = {
          [KEYS.wipe]: override.wipe ? 'true' : 'false',
          [KEYS.attempts]: String(parseAttempts(override.attempts, DEFAULT_ATTEMPTS)),
        };
        await api.setDevicePrefs(deviceId, body, override.baseVersion ?? config?.configVersion);
        onToast?.('Override pushed to device', 'success');
      }
      await reloadConfig?.();
      setEditingDevice(null);
    } catch (e) {
      if (e?.status === 409) {
        setConflict(true);
        onToast?.('Configuration changed in another session — reload latest', 'warning');
      } else {
        onToast?.('Save failed: ' + e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  const devicePrefs = config?.devicePreferences || {};

  return (
    <div className="col" style={{ gap: 14 }} data-screen-label="08 Security">
      {conflict && (
        <div className="card" style={{ borderColor: 'rgba(255,181,71,0.5)' }}>
          <div className="row between wrap" style={{ gap: 8 }}>
            <span style={{ fontSize: 12.5 }}>Configuration changed in another session. Your unsaved edits are preserved below.</span>
            <button type="button" className="btn sm primary" onClick={reloadLatest}>Reload latest</button>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <div className="titlewrap">
            <span className="eyebrow">Global Default</span>
            <span className="title">App-Lock Wipe Policy</span>
          </div>
          <div className="right">
            {enforced
              ? <span className="chip teal uc"><span className="dot"/> Enforced</span>
              : <span className="chip"><span className="dot"/> Per-device</span>}
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="lbl">Push global failed-PIN policy</div>
            <div className="desc">
              SpatialFin PIN enrollment and secondary Wipe PIN (duress) are configured locally on each device and never sync to Companion. When enabled here, devices enrolled in SpatialFin PIN mode adopt this wipe-on-failure policy.
            </div>
          </div>
          <div className="ctl">
            <Toggle on={enforced} onChange={(v) => { setDirty(true); setEnforced(v); }}/>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="lbl">Wipe data on failed PIN</div>
            <div className="desc">Applies to devices using SpatialFin PIN mode.</div>
          </div>
          <div className="ctl">
            <Toggle on={wipe} onChange={(v) => { setDirty(true); setWipe(v); }} disabled={!enforced}/>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <label className="lbl" htmlFor="sec-max-attempts">Allowed PIN attempts before wipe</label>
            <div className="desc">
              Choose 3, 5 (default), 8, or 10. Limits above 3 require SpatialFin 3.2+; older app versions enforce at most 3 attempts.
            </div>
          </div>
          <div className="ctl">
            <AttemptSelect
              id="sec-max-attempts"
              value={attempts}
              disabled={!enforced}
              onChange={(val) => { setDirty(true); setAttempts(val); }}
            />
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" className="btn primary" disabled={busy} onClick={save}>
            <Icon name="check" size={13}/> {busy ? 'Saving…' : 'Save Global Security'}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="titlewrap">
            <span className="eyebrow">Per-Device</span>
            <span className="title">{devices.length} devices</span>
          </div>
          <div className="right">
            <span className="chip">Pushes over WebSocket · &lt;5s</span>
          </div>
        </div>
        {devices.length === 0 ? (
          <div className="empty">No devices have synced yet.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Device</th>
                <th style={{ width: 190 }}>Policy</th>
                <th style={{ width: 150 }}>Last Seen</th>
                <th style={{ width: 90 }}/>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => {
                const id = d.deviceId || d.id;
                const overrides = devicePrefs[id] || {};
                const hasCustom = hasPolicy(overrides);
                const parsedAttempts = parseAttempts(overrides[KEYS.attempts], DEFAULT_ATTEMPTS);
                return (
                  <tr key={id}>
                    <td>
                      <div className="row" style={{ gap: 10 }}>
                        <Icon name="headset" size={14} style={{ color: 'var(--t-2)' }}/>
                        <span style={{ fontWeight: 600, color: 'var(--t-0)' }}>{d.name || d.deviceName || id}</span>
                      </div>
                    </td>
                    <td>
                      {hasCustom ? (
                        <span className="chip warn">
                          <span className="dot"/> Custom ({overrides[KEYS.wipe] === 'true' ? `wipe after ${parsedAttempts}` : 'no wipe'})
                        </span>
                      ) : (
                        <span className="muted">inherits global</span>
                      )}
                    </td>
                    <td className="muted tnum" style={{ fontSize: 11 }}>
                      {d.lastSeenAt ? ago(d.lastSeenAt) : '—'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => setEditingDevice({
                          deviceId: id,
                          name: d.name || d.deviceName || id,
                          enforced: hasCustom,
                          wipe: overrides[KEYS.wipe] === 'true',
                          attempts: parseAttempts(overrides[KEYS.attempts], DEFAULT_ATTEMPTS),
                          baseVersion: config?.configVersion ?? null,
                        })}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editingDevice && (
        <DeviceOverrideModal
          state={editingDevice}
          onChange={setEditingDevice}
          onSave={() => saveDeviceOverride(editingDevice.deviceId, editingDevice)}
          onClear={() => saveDeviceOverride(editingDevice.deviceId, { ...editingDevice, enforced: false })}
          onClose={() => setEditingDevice(null)}
          busy={busy}
        />
      )}
    </div>
  );
}

function DeviceOverrideModal({ state, onChange, onSave, onClear, onClose, busy }) {
  return (
    <Modal
      title={state.name}
      eyebrow="Per-device policy override"
      width={480}
      onClose={onClose}
      footer={
        <>
          {state.enforced && (
            <button type="button" className="btn danger" onClick={onClear} disabled={busy}>
              Clear override
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={onSave} disabled={busy}>
            <Icon name="check" size={13}/> {busy ? 'Pushing…' : 'Push to device'}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 10 }}>
        <div className="setting-row">
          <div>
            <label className="lbl" htmlFor="dev-override-enforced">Custom wipe policy</label>
            <div className="desc">Override global failed-PIN wipe behavior for this device.</div>
          </div>
          <div className="ctl">
            <Toggle
              on={state.enforced}
              onChange={(v) => onChange({ ...state, enforced: v })}
            />
          </div>
        </div>
        {state.enforced && (
          <>
            <div className="setting-row">
              <div><label className="lbl" htmlFor="dev-override-wipe">Wipe data on failed PIN</label></div>
              <div className="ctl">
                <Toggle on={state.wipe} onChange={(v) => onChange({ ...state, wipe: v })}/>
              </div>
            </div>
            <div className="setting-row">
              <div>
                <label className="lbl" htmlFor="dev-override-attempts">Allowed PIN attempts</label>
                <div className="desc">Limits above 3 require SpatialFin 3.2+.</div>
              </div>
              <div className="ctl">
                <AttemptSelect
                  id="dev-override-attempts"
                  value={state.attempts}
                  disabled={false}
                  onChange={(val) => onChange({ ...state, attempts: val })}
                />
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

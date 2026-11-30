// How Doppio is started on this server, chosen in the app (Doppio setup) and
// kept in doppio_settings. Only a developer may change these: they decide which
// program the backend's own account runs. Each value is checked when saved and
// again when read back.
const EDITOR_ROLES = ['developer'];

const LAUNCHERS = ['off', 'local'];
const IDLE_STOP_HOURS = ['0', '1', '4', '12', '24', '72'];

const FIELDS = {
  launcher: { label: 'Starting Doppio', value: 'off', ok: v => LAUNCHERS.includes(v), expects: 'off or local' },
  // The folder that holds app/doppio-web; services/doppioInstall.js checks it.
  installDir: { label: 'Doppio folder', value: '', ok: v => v === '' || (v.length <= 500 && v.startsWith('/') && !v.includes('\0')), expects: 'the full path of the Doppio folder' },
  // '0' never stops an unused Doppio.
  idleStopHours: { label: 'Stop when unused', value: '12', ok: v => IDLE_STOP_HOURS.includes(v), expects: 'one of the offered times' }
};

const defaults = () => Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, field.value]));

async function loadSettings(conn) {
  const rows = await conn.query('SELECT setting_key, setting_value FROM doppio_settings');
  const settings = defaults();
  rows.forEach(row => {
    const field = Object.prototype.hasOwnProperty.call(FIELDS, row.setting_key) && FIELDS[row.setting_key];
    if (field && field.ok(row.setting_value)) settings[row.setting_key] = row.setting_value;
  });
  return settings;
}

// Takes the fields present in the request. Returns { values } or { error }.
function checkValues(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'settings object is required' };
  const values = {};
  for (const [key, field] of Object.entries(FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const value = typeof input[key] === 'string' ? input[key].trim() : null;
    if (value === null || !field.ok(value)) return { error: `${field.label}: enter ${field.expects}` };
    values[key] = value;
  }
  return { values };
}

async function saveSettings(conn, values, userId) {
  await conn.beginTransaction();
  try {
    for (const [key, value] of Object.entries(values)) {
      await conn.query('REPLACE INTO doppio_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)', [key, value, userId]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

module.exports = { EDITOR_ROLES, FIELDS, defaults, loadSettings, checkValues, saveSettings };

// The job settings chosen in the app (Doppio setup), kept in doppio_settings.
// Every value ends up on an #SBATCH line of a script that is run, so each one is
// checked against a strict pattern when saved and again when read back.
const EDITOR_ROLES = ['developer', 'administrator'];

// SLURM's forms: minutes, m:ss, h:mm:ss, d-h, d-h:mm, d-h:mm:ss. All zeros would
// mean "no limit", and the time limit is all that ends a session today.
const TIME = /^(\d{1,5}(:\d{2})?|\d{1,3}:\d{2}:\d{2}|\d{1,3}-\d{1,2}(:\d{2}){0,2})$/;
const GRES_ITEM = '[A-Za-z][A-Za-z0-9_./-]*(:[A-Za-z0-9_.-]+){0,2}';
const GRES = new RegExp(`^${GRES_ITEM}(,${GRES_ITEM})*$`);

const FIELDS = {
  // '' leaves --partition out, so sbatch uses the cluster's default partition.
  partition: { label: 'Partition', value: '', ok: v => v === '' || /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(v), expects: 'a partition name' },
  cpusPerTask: { label: 'CPUs', value: '4', ok: v => /^[1-9]\d{0,3}$/.test(v), expects: 'a whole number from 1' },
  mem: { label: 'Memory', value: '16G', ok: v => /^[1-9]\d{0,8}[KMGT]?$/.test(v), expects: 'a number with K, M, G or T, for example 16G' },
  time: { label: 'Time limit', value: '04:00:00', ok: v => TIME.test(v) && /[1-9]/.test(v), expects: 'a SLURM time limit, for example 04:00:00 or 1-00:00:00' },
  gres: { label: 'GPUs / generic resources', value: '', ok: v => v === '' || (v.length <= 200 && GRES.test(v)), expects: 'empty, or for example gpu:1' }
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

// The module's fixed configuration plus the saved settings, as submit.sh needs it.
function jobConfig(cfg, settings) {
  return {
    ...cfg,
    slurmPartition: settings.partition || null,
    slurmCpusPerTask: settings.cpusPerTask,
    slurmMem: settings.mem,
    slurmTime: settings.time,
    slurmGres: settings.gres || null
  };
}

// The partitions the SLURM module reports, asked as the calling user. isDefault
// needs SLURM module 0.1.51; without it the default is simply not named.
async function listPartitions(coreApi, authHeader) {
  const result = await coreApi.callModule(authHeader, 'slurm', 'GET', '/external/cluster-state', { params: { scope: 'own' } });
  const reported = result.ok && result.data && result.data.partitions;
  if (!Array.isArray(reported)) {
    const message = (result.data && result.data.message) || result.error || `SLURM answered ${result.status}`;
    return { partitions: [], error: message };
  }
  return {
    partitions: reported.filter(p => p && typeof p.name === 'string')
      .map(p => ({ name: p.name, state: p.state || null, isDefault: p.isDefault === true })),
    error: null
  };
}

module.exports = { EDITOR_ROLES, FIELDS, defaults, loadSettings, checkValues, saveSettings, jobConfig, listPartitions };

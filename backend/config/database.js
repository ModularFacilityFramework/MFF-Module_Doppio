const mariadb = require('mariadb');

// One config mechanism, no exceptions (docs/MFF-Core_env-policy.md):
// database credentials come back from the exact same coreApi.getModuleConfig()
// call as every other setting this module needs - core's provisioner writes
// them into App_backend/.env automatically on Install, no
// module.manifest.json config[] declaration needed for them. This module
// never reads a file of its own for any config, database credentials
// included.
function createPool(cfg) {
  return mariadb.createPool({
    host: cfg.DB_HOST || '127.0.0.1',
    user: cfg.DB_USER,
    password: cfg.DB_PASSWORD,
    database: cfg.DB_NAME,
    connectionLimit: Number(cfg.DB_CONNECTION_LIMIT) || 5,
    bigIntAsNumber: true,
    insertIdAsNumber: true
  });
}

module.exports = createPool;

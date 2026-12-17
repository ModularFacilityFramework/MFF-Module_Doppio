// Module entry point. mff-core's auto-loader (App_backend/src/core/services/moduleLoader.js)
// requires this file and calls register(coreApi) once at startup - see docs/MFF-Core_module-core-api.md
// for the full coreApi contract. This file is the ONLY place this module talks to core.
const express = require('express');
const manifest = require('../module.manifest.json');
const createPool = require('./config/database');
const buildSettingsRouter = require('./routes/settingsRoutes');
const buildServerRouter = require('./routes/serverRoutes');
const buildProxyRouter = require('./routes/proxyRoutes');
const startTemplateAdoption = require('./services/templateAdoption');
const createDailyReport = require('./services/dailyReport');
const { createDoppioServers } = require('./services/doppioServers');

module.exports = function register(coreApi) {
  // One config mechanism, no exceptions (docs/MFF-Core_env-policy.md) - this
  // one call returns database credentials AND every key this module
  // declared in module.manifest.json's config array, together, prefix
  // stripped. Never called more than once; everything downstream that
  // needs a config value takes the resolved object, not coreApi itself.
  const cfg = coreApi.getModuleConfig();
  const modulePool = createPool(cfg);
  const moduleApi = { ...coreApi, pool: modulePool };

  const router = express.Router();
  // MODULE_DOPPIO_PATH in core's .env: where Doppio is installed on this server.
  const servers = createDoppioServers(moduleApi, { folder: cfg.PATH });
  router.use(buildSettingsRouter(moduleApi));
  router.use(buildServerRouter(moduleApi, servers));
  router.use(buildProxyRouter(moduleApi, servers));
  servers.startSweeping();
  startTemplateAdoption(moduleApi);
  // core 0.1.379 and later; an older core has no daily report.
  if (coreApi.registerDailyReport) coreApi.registerDailyReport(createDailyReport(moduleApi), { area: 'prediction' });

  return {
    router,
    moduleId: manifest.id,
    label: manifest.label,
    version: manifest.version
  };
};

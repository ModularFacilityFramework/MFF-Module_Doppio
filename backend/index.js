// Module entry point. mff-core's auto-loader (App_backend/src/core/services/moduleLoader.js)
// requires this file and calls register(coreApi) once at startup - see docs/MFF-Core_module-core-api.md
// for the full coreApi contract. This file is the ONLY place this module talks to core.
const express = require('express');
const manifest = require('../module.manifest.json');
const createPool = require('./config/database');
const resolveDoppioConfig = require('./config/doppioConfig');
const buildPageAccessRouter = require('./routes/pageAccessRoutes');
const buildSettingsRouter = require('./routes/settingsRoutes');
const buildSessionRouter = require('./routes/sessionRoutes');
const buildProxyRouter = require('./routes/proxyRoutes');
const startTemplateAdoption = require('./services/templateAdoption');

module.exports = function register(coreApi) {
  // One config mechanism, no exceptions (docs/MFF-Core_env-policy.md) - this
  // one call returns database credentials AND every key this module
  // declared in module.manifest.json's config array, together, prefix
  // stripped. Never called more than once; everything downstream that
  // needs a config value takes the resolved object, not coreApi itself.
  const cfg = coreApi.getModuleConfig();
  const modulePool = createPool(cfg);
  const doppioConfig = resolveDoppioConfig(cfg);
  const moduleApi = { ...coreApi, pool: modulePool };

  const router = express.Router();
  router.use(buildPageAccessRouter(moduleApi));
  router.use(buildSettingsRouter(moduleApi));
  router.use(buildSessionRouter(moduleApi, doppioConfig));
  router.use(buildProxyRouter(moduleApi));
  startTemplateAdoption(moduleApi);

  return {
    router,
    moduleId: manifest.id,
    label: manifest.label,
    version: manifest.version
  };
};

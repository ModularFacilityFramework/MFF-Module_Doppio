// Module entry point. mff-core's auto-loader (App_backend/src/core/services/moduleLoader.js)
// requires this file and calls register(coreApi) once at startup - see docs/MFF-Core_module-core-api.md
// for the full coreApi contract. This file is the ONLY place this module talks to core.
const express = require('express');
const path = require('path');
const manifest = require('../module.manifest.json');
const modulePool = require('./config/database');
const resolvePandda2InspectConfig = require('./config/pandda2InspectConfig');
const buildExampleRouter = require('./routes/exampleRoutes');
const buildPageAccessRouter = require('./routes/pageAccessRoutes');
const buildConfigRouter = require('./routes/configRoutes');
const buildDeployRouter = require('./routes/deployRoutes');

module.exports = function register(coreApi) {
  const moduleApi = { ...coreApi, pool: modulePool };
  const router = express.Router();
  router.use(buildExampleRouter(moduleApi));
  router.use(buildPageAccessRouter(moduleApi));
  router.use(buildConfigRouter(moduleApi));
  router.use(buildDeployRouter(moduleApi));

  // Serves the embedded app's own build directly - no separate hosting,
  // no admin-configured external URL. Every user's browser independently
  // loads this same static bundle, same as any other client-side web app.
  // Only mounted when PANDDA2INSPECT_APP_DIR is actually configured;
  // config is read once here (matches every other coreApi.getModuleConfig()
  // caveat - needs a backend restart to pick up a changed value).
  const { appDir } = resolvePandda2InspectConfig(coreApi);
  if (appDir) {
    router.use('/app', express.static(path.join(appDir, 'dist')));
  }

  return {
    router,
    moduleId: manifest.id,
    label: manifest.label,
    version: manifest.version
  };
};

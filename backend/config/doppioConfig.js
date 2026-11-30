// What is fixed per installation. The job settings people choose (partition,
// CPUs, memory, time limit, GPUs) are set in the app - Doppio setup, see
// services/doppioSettings.js - never in App_backend/.env.
//
// LOAD_CMD and BIN are the two optional values still read through the one
// coreApi.getModuleConfig() call backend/index.js makes (docs/MFF-Core_env-policy.md).
// Both are written into a shell script that is run on the cluster, so they are
// deliberately not editable from the app: that would let a web account run any
// command there.
function resolveDoppioConfig(cfg) {
  return {
    loadCmd: cfg.LOAD_CMD || null,
    bin: cfg.BIN || 'doppio-web',
    workdirSubdir: 'doppio-sessions', // under the user's workspace
    startupTimeoutS: 120, // submit.sh waits this long for doppio-web to be ready
    statusPollIntervalMs: 3000, // at most one SLURM/status-file check per session in this time
    statusPollTimeoutMs: 180000 // a session still not running after this is shown as failed
  };
}

module.exports = resolveDoppioConfig;

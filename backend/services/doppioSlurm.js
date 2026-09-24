// Builds the sbatch submission artifacts for a doppio-web session and reads
// back the status file its own script writes once doppio-web is confirmed
// listening. Pure filesystem/string logic, no Express - see
// backend/routes/sessionRoutes.js for how this is called.
//
// The SLURM module (docs/MFF-Module-SLURM_slurm-config.md) never creates or
// reads workDir's contents itself - whoever provisions workDir (this
// module) owns writing submit.sh before calling POST /external/jobs, and
// owns reading back whatever that script produces. There is no coreApi/SLURM
// primitive for a live port or WebSocket upgrade (see
// docs/MFF-Module-Doppio_config.md's "coreApi gaps" section) - this
// status-file handoff is how that gap is worked around entirely within
// this module.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

// sbatch --job-name and this script's own #SBATCH directives are plain text
// interpolated directly into a shell script that gets executed - an
// unsanitized user-supplied jobName is a command/directive-injection vector
// (e.g. embedded newlines adding extra #SBATCH lines or shell commands).
function sanitizeJobName(jobName) {
  const cleaned = String(jobName || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64);
  return cleaned || 'doppio';
}

// Open item (see docs/MFF-Module-Doppio_config.md's "coreApi gaps"/open
// items section): doppio-web's own docs describe app-settings.json only as
// "the current project setting" it reads at startup, without documenting
// its full schema or exact lookup path (cwd-relative? a fixed
// ~/.config-style location? something else?). project_directory is this
// plan's best-guess key name - verify against a real doppio-web install
// before trusting this as fact, per the plan's verification section.
function buildAppSettings({ workDir }) {
  return JSON.stringify({ project_directory: path.join(workDir, 'project') }, null, 2);
}

function buildSubmitScript({ workDir, jobName, token, baseUrlPath, cfg }) {
  const safeJobName = sanitizeJobName(jobName);
  const lines = [
    '#!/bin/bash',
    `#SBATCH --job-name=${safeJobName}`,
    `#SBATCH --partition=${cfg.slurmPartition}`,
    `#SBATCH --cpus-per-task=${cfg.slurmCpusPerTask}`,
    `#SBATCH --mem=${cfg.slurmMem}`,
    `#SBATCH --time=${cfg.slurmTime}`
  ];
  if (cfg.slurmGres) lines.push(`#SBATCH --gres=${cfg.slurmGres}`);
  lines.push('');
  if (cfg.loadCmd) {
    lines.push(cfg.loadCmd);
    lines.push('');
  }
  lines.push(
    // Deliberately not -e: a doppio-web crash must still let this script
    // reach the "write an error status" branch below, not just die silently.
    'set -uo pipefail',
    '',
    `WORK_DIR="${workDir}"`,
    'STATUS_FILE="$WORK_DIR/doppio-status.json"',
    'ERROR_FILE="$WORK_DIR/doppio-status.json.error"',
    'LOG_FILE="$WORK_DIR/doppio-web.log"',
    `TOKEN="${token}"`,
    `PORT=$(python3 -c "import socket; s=socket.socket(); s.bind(('',0)); print(s.getsockname()[1]); s.close()")`,
    'HOST=$(hostname -f)',
    '',
    `cat > "$WORK_DIR/app-settings.json" <<'JSON'`,
    buildAppSettings({ workDir }),
    'JSON',
    '',
    `DOPPIO_TOKEN="$TOKEN" DOPPIO_BASE_URL="${baseUrlPath}" \\`,
    `  nohup ${cfg.bin} --host "$HOST" --port "$PORT" --no-browser \\`,
    '  > "$LOG_FILE" 2>&1 &',
    'DOPPIO_PID=$!',
    '',
    'ELAPSED=0',
    `while [ $ELAPSED -lt ${cfg.startupTimeoutS} ]; do`,
    '  if grep -q "Doppio is now running." "$LOG_FILE" 2>/dev/null; then',
    '    printf \'{"host":"%s","port":%s,"pid":%s}\\n\' "$HOST" "$PORT" "$DOPPIO_PID" > "$STATUS_FILE"',
    '    break',
    '  fi',
    '  if ! kill -0 $DOPPIO_PID 2>/dev/null; then',
    '    echo \'{"error":"doppio-web exited before becoming ready"}\' > "$ERROR_FILE"',
    '    exit 1',
    '  fi',
    '  sleep 2; ELAPSED=$((ELAPSED+2))',
    'done',
    'if [ ! -f "$STATUS_FILE" ]; then',
    '  echo \'{"error":"timed out waiting for doppio-web to start"}\' > "$ERROR_FILE"',
    '  kill $DOPPIO_PID 2>/dev/null; exit 1',
    'fi',
    '',
    // Keeps the sbatch allocation (and doppio-web) alive until --time
    // expires or the process itself exits.
    'wait $DOPPIO_PID',
    ''
  );
  return lines.join('\n');
}

// Writes submit.sh into workDir. app-settings.json is written by submit.sh
// itself at job-start time (not here) since it's generated fresh each run
// from the same buildAppSettings() call embedded in the script text.
async function writeSubmitScript({ workDir, jobName, token, baseUrlPath, cfg }) {
  await fs.promises.mkdir(workDir, { recursive: true });
  const script = buildSubmitScript({ workDir, jobName, token, baseUrlPath, cfg });
  const scriptPath = path.join(workDir, 'submit.sh');
  await fs.promises.writeFile(scriptPath, script, { mode: 0o755 });
  return scriptPath;
}

// Reads back what submit.sh wrote. Assumes workDir (the shared/networked
// workspace path from coreApi.getUserWorkspacePath) is also readable from
// the app server process running this module's backend, not just from
// compute nodes - the same assumption ABCFold's own result-reading already
// relies on.
async function pollStatusFile(workDir) {
  const statusPath = path.join(workDir, 'doppio-status.json');
  const errorPath = path.join(workDir, 'doppio-status.json.error');
  try {
    const raw = await fs.promises.readFile(statusPath, 'utf8');
    const data = JSON.parse(raw);
    return { state: 'running', host: data.host, port: data.port };
  } catch (err) {
    if (err.code !== 'ENOENT') return { state: 'error', error: `Failed to read status file: ${err.message}` };
  }
  try {
    const raw = await fs.promises.readFile(errorPath, 'utf8');
    const data = JSON.parse(raw);
    return { state: 'error', error: data.error || 'doppio-web failed to start' };
  } catch (err) {
    if (err.code !== 'ENOENT') return { state: 'error', error: `Failed to read error file: ${err.message}` };
  }
  return { state: 'pending' };
}

module.exports = {
  generateToken,
  sanitizeJobName,
  buildAppSettings,
  buildSubmitScript,
  writeSubmitScript,
  pollStatusFile
};

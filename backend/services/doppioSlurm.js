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

// doppio-web reads its settings from one place only,
// $XDG_CONFIG_HOME/ccpem/doppio/doppio-config/app-settings.json (~/.config when
// unset), checked against Doppio 1.6.0b1. These are its own template defaults;
// the settings the user already has take their place, except the two project
// keys.
function buildAppSettings({ workDir }) {
  const projectDirectory = path.join(workDir, 'project');
  return JSON.stringify({
    apiCheckTimeoutMs: 1000,
    knownProjects: [projectDirectory],
    maxResultSizeMB: 100,
    projectDirectory,
    suggestHiddenFilesAsInput: false,
    themeFile: 'doppio_default.json'
  }, null, 2);
}

// Merges the heredoc's JSON (stdin) with the copied user settings. No single
// quotes in here: bash passes it to python3 -c inside them.
const MERGE_SETTINGS_PY = [
  'import json, sys',
  'base = json.load(sys.stdin)',
  'try:',
  '    with open(sys.argv[1]) as f:',
  '        merged = {**base, **json.load(f)}',
  'except (OSError, ValueError, TypeError):',
  '    merged = dict(base)',
  'for key in ("projectDirectory", "knownProjects"):',
  '    merged[key] = base[key]',
  'with open(sys.argv[1], "w") as f:',
  '    json.dump(merged, f, indent=2)'
];

// Gives the session a config home of its own, so doppio-web never opens or
// changes the user's own Doppio project and settings. Pipeliner and other tools
// read the same config home, so everything but Doppio's settings is linked to the
// user's. A failure must stop the job: doppio-web would otherwise start on
// whatever project the copied settings name.
function buildConfigLines({ workDir }) {
  return [
    // eslint-disable-next-line no-template-curly-in-string -- bash, not JavaScript
    'USER_CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}"',
    'CONFIG_HOME="$WORK_DIR/config"',
    'SETTINGS_DIR="$CONFIG_HOME/ccpem/doppio/doppio-config"',
    'RUNTIME_DIR="$WORK_DIR/runtime"',
    '',
    'link_others() { # link everything in $1 into $2, except the entry named $3',
    '  local entry name',
    '  for entry in "$1"/* "$1"/.[!.]*; do',
    // eslint-disable-next-line no-template-curly-in-string -- bash, not JavaScript
    '    name="${entry##*/}"',
    '    if [ -e "$entry" ] && [ "$name" != "$3" ] && [ ! -e "$2/$name" ]; then',
    '      ln -s "$entry" "$2/$name" || return 1',
    '    fi',
    '  done',
    '}',
    '',
    'prepare_config() {',
    '  mkdir -p "$SETTINGS_DIR" "$RUNTIME_DIR" || return 1',
    '  link_others "$USER_CONFIG" "$CONFIG_HOME" ccpem || return 1',
    '  link_others "$USER_CONFIG/ccpem" "$CONFIG_HOME/ccpem" doppio || return 1',
    '  if [ -d "$USER_CONFIG/ccpem/doppio/doppio-config" ]; then',
    '    cp -R "$USER_CONFIG/ccpem/doppio/doppio-config/." "$SETTINGS_DIR/" || return 1',
    '    chmod -R u+w "$SETTINGS_DIR" || return 1',
    '  fi',
    `  python3 -c '${MERGE_SETTINGS_PY.join('\n')}' "$SETTINGS_DIR/app-settings.json" <<'JSON'`,
    buildAppSettings({ workDir }),
    'JSON',
    '}',
    '',
    'if ! prepare_config; then',
    '  echo \'{"error":"could not prepare the Doppio settings for this session"}\' > "$ERROR_FILE"',
    '  exit 1',
    'fi',
    ''
  ];
}

function buildSubmitScript({ workDir, jobName, token, baseUrlPath, cfg }) {
  const safeJobName = sanitizeJobName(jobName);
  const lines = [
    '#!/bin/bash',
    `#SBATCH --job-name=${safeJobName}`,
    `#SBATCH --cpus-per-task=${cfg.slurmCpusPerTask}`,
    `#SBATCH --mem=${cfg.slurmMem}`,
    `#SBATCH --time=${cfg.slurmTime}`
  ];
  // With no partition line, sbatch uses the cluster's default partition.
  if (cfg.slurmPartition) lines.push(`#SBATCH --partition=${cfg.slurmPartition}`);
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
    ...buildConfigLines({ workDir }),
    // doppio-web prints its token into this log: a new file, for its owner
    // only. Anything already there goes (a link itself, never its target).
    'rm -f -- "$LOG_FILE"',
    'if ! (umask 077 && set -o noclobber && : > "$LOG_FILE"); then',
    '  echo \'{"error":"could not create the Doppio log file"}\' > "$ERROR_FILE"',
    '  exit 1',
    'fi',
    '',
    'XDG_CONFIG_HOME="$CONFIG_HOME" DOPPIO_RUNTIME_DIR="$RUNTIME_DIR" \\',
    `  DOPPIO_TOKEN="$TOKEN" DOPPIO_BASE_URL="${baseUrlPath}" \\`,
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

// workDir is under the user's workspace, so what is in it is not to be trusted:
// a link planted there must not make the backend read or write somewhere else.

// Neither of the last two folders (the module's own, and the session's) may be
// a link.
async function checkOwnFolders(workDir) {
  const parent = path.dirname(workDir);
  const expected = path.join(await fs.promises.realpath(path.dirname(parent)), path.basename(parent), path.basename(workDir));
  if (await fs.promises.realpath(workDir) !== expected) throw new Error('The session folder is a link');
}

// Writes submit.sh into workDir. The session's Doppio settings are written by
// submit.sh itself at job-start time, from the compute node's view of the user's
// config.
async function writeSubmitScript({ workDir, jobName, token, baseUrlPath, cfg }) {
  await fs.promises.mkdir(workDir, { recursive: true });
  await checkOwnFolders(workDir);
  // Leftovers are removed (a link itself, never its target); status files must
  // come from this launch.
  for (const name of ['submit.sh', 'doppio-status.json', 'doppio-status.json.error']) {
    await fs.promises.rm(path.join(workDir, name), { force: true });
  }
  const script = buildSubmitScript({ workDir, jobName, token, baseUrlPath, cfg });
  const scriptPath = path.join(workDir, 'submit.sh');
  // 'wx' never writes through anything already there. The script holds the
  // session's token: for its owner only.
  await fs.promises.writeFile(scriptPath, script, { mode: 0o700, flag: 'wx' });
  return scriptPath;
}

const MAX_JOB_FILE_BYTES = 4096;
const HOST_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,252}$/;

// A small plain file written by the job, parsed. Links are not followed.
async function readJobFile(file) {
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) throw new Error('not a plain file');
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAX_JOB_FILE_BYTES + 1), 0, MAX_JOB_FILE_BYTES + 1, 0);
    if (bytesRead > MAX_JOB_FILE_BYTES) throw new Error('too large');
    return JSON.parse(buffer.toString('utf8', 0, bytesRead));
  } finally {
    await handle.close();
  }
}

// The user sees this, so it never repeats anything the file holds (a JSON
// parser's own message can).
const unreadable = (what, err) => ({ state: 'error', error: `Failed to read the ${what} file${err.code ? ` (${err.code})` : ''}` });

// Reads back what submit.sh wrote. Assumes workDir (the shared/networked
// workspace path from coreApi.getUserWorkspacePath) is also readable from
// the app server process running this module's backend, not just from
// compute nodes - the same assumption ABCFold's own result-reading already
// relies on.
async function pollStatusFile(workDir) {
  const statusPath = path.join(workDir, 'doppio-status.json');
  const errorPath = path.join(workDir, 'doppio-status.json.error');
  try {
    const data = await readJobFile(statusPath);
    // host and port become the proxy's target, "http://host:port".
    const usable = data && typeof data.host === 'string' && HOST_NAME.test(data.host)
      && Number.isInteger(data.port) && data.port >= 1024 && data.port <= 65535;
    if (!usable) return { state: 'error', error: 'The status file does not name a usable address' };
    return { state: 'running', host: data.host, port: data.port };
  } catch (err) {
    if (err.code !== 'ENOENT') return unreadable('status', err);
  }
  try {
    const data = await readJobFile(errorPath);
    const message = data && typeof data.error === 'string' ? data.error.slice(0, 200) : '';
    return { state: 'error', error: message || 'doppio-web failed to start' };
  } catch (err) {
    if (err.code !== 'ENOENT') return unreadable('error', err);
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

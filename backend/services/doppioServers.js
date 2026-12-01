// One doppio-web server per user: starting it, knowing whether it is up, and
// stopping it. The rows are in doppio_servers.
//
// The only way to start one today is the local launcher: doppio-web runs on the
// MFF server as the account MFF's backend itself runs under. So it is off until
// a developer switches it on in Doppio setup, and it starts Doppio only for a
// developer whose MFF user name is that account - nobody gets a program running
// as somebody else.
//
// doppio-web listens on 127.0.0.1 on a port it picks itself. Its token is made
// here, handed to it in its environment and never sent to a browser. Its output
// (which prints the token) goes to a file only the account can read.
const childProcess = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const manifest = require('../../module.manifest.json');
const doppioSettings = require('./doppioSettings');
const doppioProcess = require('./doppioProcess');
const { checkInstall } = require('./doppioInstall');
const { prepareWorkDir } = require('./doppioWorkDir');

const DEVELOPER_ROLE = 'developer';
const AUTH_COOKIE = 'doppio_auth';
const STARTUP_TIMEOUT_MS = 120 * 1000;
const STOP_TIMEOUT_MS = 10 * 1000;
const SWEEP_MS = 60 * 1000;
const PORT_CHECK_CACHE_MS = 1000;
const OWNER_CACHE_MS = 30 * 1000;
const USE_STEP_MS = 60 * 1000;
const LOG_READ_BYTES = 256 * 1024;
const ACTIVE = ['starting', 'running'];

const OFF_MESSAGE = 'Starting Doppio is switched off. A developer can switch it on in Doppio setup.';
const ACCOUNT_MESSAGE = 'On this server Doppio can only be started for a developer whose MFF user name is the account MFF runs under.';
const ROOT_MESSAGE = 'Doppio is not started by an MFF that runs as root.';

// The login profile gives Doppio and its jobs the programs the account normally
// has. The two folders are set again afterwards, so a profile cannot send Doppio
// to the account's own settings.
const LAUNCH_SCRIPT = 'export XDG_CONFIG_HOME="$MFF_DOPPIO_CONFIG_HOME" DOPPIO_RUNTIME_DIR="$MFF_DOPPIO_RUNTIME_DIR"; exec "$0" "$@"';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const accountName = () => os.userInfo().username;

const basePathFor = (coreApi, id) => `${coreApi.apiBasePath}${manifest.mountPath}/sessions/${id}/proxy`;

// Why this user may not have a Doppio started, or null.
function blockReason(user, settings) {
  if (process.getuid() === 0) return ROOT_MESSAGE;
  if (settings.launcher !== 'local') return OFF_MESSAGE;
  const isDeveloper = !!user && Array.isArray(user.roles) && user.roles.includes(DEVELOPER_ROLE);
  if (!isDeveloper || user.username !== accountName()) return ACCOUNT_MESSAGE;
  return null;
}

// Doppio gets an environment built from nothing: the backend's own holds MFF's
// secrets and must never reach it.
function buildEnv({ dirs, token, basePath }) {
  const account = accountName();
  return {
    HOME: os.homedir(),
    USER: account,
    LOGNAME: account,
    SHELL: '/bin/bash',
    PATH: '/usr/local/bin:/usr/bin:/bin',
    LANG: 'C.UTF-8',
    MFF_DOPPIO_CONFIG_HOME: dirs.configHome,
    MFF_DOPPIO_RUNTIME_DIR: dirs.runtimeDir,
    XDG_CONFIG_HOME: dirs.configHome,
    DOPPIO_RUNTIME_DIR: dirs.runtimeDir,
    DOPPIO_TOKEN: token,
    DOPPIO_AUTH_COOKIE_NAME: AUTH_COOKIE,
    DOPPIO_BASE_URL: basePath
  };
}

// The port doppio-web says it listens on, once it says it is running. The log is
// in the user's workspace: a link is not followed.
async function readPort(logFile) {
  let handle;
  try {
    handle = await fs.promises.open(logFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!(await handle.stat()).isFile()) return null;
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(LOG_READ_BYTES), 0, LOG_READ_BYTES, 0);
    const text = buffer.toString('utf8', 0, bytesRead);
    if (!text.includes('Doppio is now running')) return null;
    const match = /http:\/\/127\.0\.0\.1:(\d{1,5})\//.exec(text);
    return match ? Number(match[1]) : null;
  } catch (err) {
    return null;
  } finally {
    if (handle) await handle.close();
  }
}

function answersAlive(port, basePath, token) {
  return new Promise(resolve => {
    const request = http.get({ host: '127.0.0.1', port, path: `${basePath}/is-alive`, headers: { Cookie: `${AUTH_COOKIE}=${token}` }, timeout: 3000 }, response => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

// Is the process the row names still the one this module started?
function isRunningProcess(row) {
  const stat = row.pid ? doppioProcess.processStat(row.pid) : null;
  return !!stat && stat.startTime === row.pid_start && stat.pgrp === Number(row.pid);
}

// A negative pid names a process group.
function signalProcess(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
  }
}
const signalGroup = (pid, signal) => signalProcess(-pid, signal);

const runtimeDirOf = row => path.join(row.work_dir, 'runtime');

// Asks the server's process group to end and makes it if it does not. Jobs
// Doppio started run outside the group and carry on.
async function endGroup(row, timeoutMs) {
  if (!row.pid) return;
  const pid = Number(row.pid);
  const leader = doppioProcess.processStat(pid);
  // The pid belongs to a later process: ours is long gone, leave that one alone.
  if (leader && leader.startTime !== row.pid_start) return;
  // With the first process gone, its number may since have named another group
  // (after a reboot, say): only members this server started are signalled.
  const members = () => doppioProcess.groupMembers(pid)
    .filter(member => leader || doppioProcess.belongsTo(member, runtimeDirOf(row)));
  const signal = name => {
    if (!members().length) return;
    if (leader) signalGroup(pid, name);
    else members().forEach(member => signalProcess(member, name));
  };
  signal('SIGTERM');
  for (const until = Date.now() + timeoutMs; Date.now() < until; await sleep(100)) {
    if (!members().length) return;
  }
  signal('SIGKILL');
}

function createDoppioServers(coreApi, options = {}) {
  const startupTimeoutMs = options.startupTimeoutMs || STARTUP_TIMEOUT_MS;
  const stopTimeoutMs = options.stopTimeoutMs || STOP_TIMEOUT_MS;
  const locks = new Map(); // owner id -> the last operation's promise
  const portCache = new Map(); // server id -> until
  const ownerCache = new Map(); // owner id -> { allowed, until }

  async function withConnection(work) {
    const conn = await coreApi.pool.getConnection();
    try {
      return await work(conn);
    } finally {
      conn.release();
    }
  }
  const query = (sql, values) => withConnection(conn => conn.query(sql, values));
  const loadSettings = () => withConnection(doppioSettings.loadSettings);
  const getRow = async id => (await query('SELECT * FROM doppio_servers WHERE id = ?', [Number(id)]))[0] || null;
  const latestFor = async ownerId => (await query('SELECT * FROM doppio_servers WHERE owner_id = ? ORDER BY id DESC LIMIT 1', [Number(ownerId)]))[0] || null;
  const activeRows = () => query("SELECT * FROM doppio_servers WHERE state IN ('starting', 'running') ORDER BY id");

  // One start, stop or check at a time for each user.
  function withLock(ownerId, work) {
    const key = Number(ownerId);
    const next = (locks.get(key) || Promise.resolve()).then(work, work);
    locks.set(key, next.catch(() => {}));
    return next;
  }

  // The server is over: its token and any ticket for it stop working.
  async function finish(row, state, message) {
    portCache.delete(Number(row.id));
    await query(
      'UPDATE doppio_servers SET state=?, last_error=?, port=NULL, token=NULL, proxy_ticket=NULL, proxy_ticket_expires_at=NULL, ended_at=? WHERE id=?',
      [state, message || null, new Date(), row.id]
    );
    return getRow(row.id);
  }

  // Brings a row up to date with the process it names.
  async function refresh(row) {
    if (!row || !ACTIVE.includes(row.state)) return row;
    if (!isRunningProcess(row)) {
      await endGroup(row, stopTimeoutMs);
      return row.state === 'starting'
        ? finish(row, 'failed', 'Doppio exited before it was ready. Its log is in the doppio-server folder of your workspace.')
        : finish(row, 'stopped', 'Doppio is no longer running.');
    }
    if (row.state !== 'starting') return row;
    const basePath = basePathFor(coreApi, row.id);
    const port = await readPort(path.join(row.work_dir, 'doppio-web.log'));
    if (port && doppioProcess.groupOwnsPort(Number(row.pid), port, process.getuid()) && await answersAlive(port, basePath, row.token)) {
      await query("UPDATE doppio_servers SET state='running', port=?, last_used_at=? WHERE id=? AND state='starting'", [port, new Date(), row.id]);
      return getRow(row.id);
    }
    if (Date.now() - new Date(row.started_at).getTime() > startupTimeoutMs) {
      await endGroup(row, stopTimeoutMs);
      return finish(row, 'failed', 'Doppio did not become ready in time. Its log is in the doppio-server folder of your workspace.');
    }
    return row;
  }

  // The user's newest server, up to date; null if they never had one.
  const current = ownerId => withLock(ownerId, async () => refresh(await latestFor(ownerId)));

  async function launch(row, workspacePath, program) {
    const dirs = await prepareWorkDir(workspacePath, process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
    const token = crypto.randomBytes(32).toString('hex');
    await fs.promises.rm(dirs.logFile, { force: true });
    const log = await fs.promises.open(dirs.logFile, 'wx', 0o600);
    let child;
    try {
      child = childProcess.spawn('/bin/bash', ['-lc', LAUNCH_SCRIPT, program, '--no-browser', '--host', '127.0.0.1', '--port', '0'], {
        cwd: os.homedir(),
        env: buildEnv({ dirs, token, basePath: basePathFor(coreApi, row.id) }),
        // Its own process group, so that it is stopped as one. A service
        // manager may still end it with the backend (systemd's default,
        // KillMode=control-group, ends everything the service started).
        detached: true,
        stdio: ['ignore', log.fd, log.fd]
      });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
    } finally {
      await log.close();
    }
    const stat = doppioProcess.processStat(child.pid);
    try {
      await query('UPDATE doppio_servers SET work_dir=?, token=?, pid=?, pid_start=? WHERE id=?',
        [dirs.workDir, token, child.pid, stat ? stat.startTime : '', row.id]);
    } catch (err) {
      // Nothing would know of it any more.
      signalGroup(child.pid, 'SIGKILL');
      throw err;
    }
  }

  // Starts the user's server, or returns the one already up.
  function start(user) {
    return withLock(user.id, async () => {
      const existing = await refresh(await latestFor(user.id));
      const settings = await loadSettings();
      const reason = blockReason(user, settings);
      if (reason) throw httpError(403, reason);
      if (existing && ACTIVE.includes(existing.state)) return existing;
      const workspace = await coreApi.getUserWorkspacePath(user);
      if (!workspace.active) throw httpError(400, 'You have no MFF workspace to run Doppio in');
      const install = await checkInstall(settings.installDir, { forbidden: [path.dirname(workspace.path)] });
      if (!install.ok) throw httpError(409, `Doppio cannot be started: ${install.error}. A developer can set the Doppio folder in Doppio setup.`);

      const inserted = await query("INSERT INTO doppio_servers (owner_id, state, work_dir, started_at) VALUES (?, 'starting', '', ?)", [user.id, new Date()]);
      const row = await getRow(inserted.insertId);
      try {
        await launch(row, workspace.path, install.program);
      } catch (err) {
        console.warn(`doppio: could not start Doppio for user ${user.id}: ${err.message}`);
        return finish(row, 'failed', `Doppio could not be started: ${err.message}`);
      }
      return getRow(row.id);
    });
  }

  async function stopRow(row, message) {
    if (!row || !ACTIVE.includes(row.state)) return row;
    await endGroup(row, stopTimeoutMs);
    return finish(row, 'stopped', message);
  }

  const stop = (ownerId, message) => withLock(ownerId, async () => stopRow(await latestFor(ownerId), message));

  async function stopAll(message) {
    for (const row of await activeRows()) await stop(row.owner_id, message);
  }

  // May this user still use a Doppio started for them? Asked for every proxied
  // request, so the answer is reused for a short while.
  async function ownerMayUse(ownerId) {
    const key = Number(ownerId);
    const cached = ownerCache.get(key);
    if (cached && cached.until > Date.now()) return cached.allowed;
    const settings = await loadSettings();
    const user = (await coreApi.listUsers()).find(u => Number(u.id) === key);
    const allowed = !!user && !blockReason({ username: user.username, roles: await coreApi.getUserRoles({ id: key }) }, settings);
    ownerCache.set(key, { allowed, until: Date.now() + OWNER_CACHE_MS });
    return allowed;
  }

  const forgetOwners = () => ownerCache.clear();

  // The port to forward a running server's requests to, or null. Checked again
  // at most a second later: see doppioProcess.js.
  function forwardPort(row) {
    if (!row || row.state !== 'running' || !row.port) return null;
    const id = Number(row.id);
    if (portCache.get(id) > Date.now()) return Number(row.port);
    if (!isRunningProcess(row) || !doppioProcess.groupOwnsPort(Number(row.pid), Number(row.port), process.getuid())) {
      portCache.delete(id);
      return null;
    }
    portCache.set(id, Date.now() + PORT_CHECK_CACHE_MS);
    return Number(row.port);
  }

  async function noteUse(row) {
    if (row.last_used_at && Date.now() - new Date(row.last_used_at).getTime() < USE_STEP_MS) return;
    await query('UPDATE doppio_servers SET last_used_at=? WHERE id=?', [new Date(), row.id]);
  }

  // Ends servers that are gone, no longer allowed, or unused for the chosen time
  // with no job of theirs still running.
  async function sweepOne(row, settings) {
    const fresh = await refresh(await getRow(row.id));
    if (!fresh || !ACTIVE.includes(fresh.state)) return;
    ownerCache.delete(Number(fresh.owner_id));
    if (!(await ownerMayUse(fresh.owner_id))) {
      await stopRow(fresh, 'Stopped because Doppio may no longer be started for this account.');
      return;
    }
    const hours = Number(settings.idleStopHours);
    if (!hours || fresh.state !== 'running') return;
    if (Date.now() - new Date(fresh.last_used_at || fresh.started_at).getTime() < hours * 3600 * 1000) return;
    if (doppioProcess.detachedProcesses(runtimeDirOf(fresh), Number(fresh.pid)).length) return;
    await stopRow(fresh, `Stopped after ${hours === 1 ? '1 hour' : `${hours} hours`} without use.`);
  }

  async function sweep() {
    const rows = await activeRows();
    if (!rows.length) return;
    const settings = await loadSettings();
    for (const row of rows) {
      await withLock(row.owner_id, () => sweepOne(row, settings))
        .catch(err => console.warn(`doppio: could not check server ${row.id}: ${err.message}`));
    }
  }

  function startSweeping(intervalMs = SWEEP_MS) {
    const timer = setInterval(() => {
      sweep().catch(err => console.warn(`doppio: could not check the running servers: ${err.message}`));
    }, intervalMs);
    if (timer.unref) timer.unref();
    return timer;
  }

  return { loadSettings, getRow, current, start, stop, stopAll, sweep, startSweeping, ownerMayUse, forgetOwners, forwardPort, noteUse };
}

module.exports = { createDoppioServers, blockReason, buildEnv, accountName, AUTH_COOKIE, OFF_MESSAGE, ACCOUNT_MESSAGE, ROOT_MESSAGE };

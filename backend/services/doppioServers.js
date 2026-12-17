// One doppio-web server per user, running as that user's own account on this
// server: the one with the same name as their MFF user name, once its owner has
// linked it to that MFF user (linkCommand below). The rows are in
// doppio_servers.
//
// Who may start one is core's to decide: whoever has this module on core's
// Access page (developers and administrators always). The Doppio folder is the server's own setting
// (MODULE_DOPPIO_PATH). Everything done as another account goes through the
// launcher (services/doppioLauncher.js, launcher/doppio-launch).
//
// doppio-web listens on 127.0.0.1 on a port it picks itself. Its token is made
// here, handed to the launcher on its standard input and never sent to a
// browser.
const crypto = require('crypto');
const manifest = require('../../module.manifest.json');
const doppioSettings = require('./doppioSettings');
const doppioProcess = require('./doppioProcess');
const doppioLauncher = require('./doppioLauncher');
const { checkInstall } = require('./doppioInstall');

const AUTH_COOKIE = 'doppio_auth';
const STARTUP_TIMEOUT_MS = 120 * 1000;
const SWEEP_MS = 60 * 1000;
const PORT_CHECK_CACHE_MS = 1000;
const OWNER_CACHE_MS = 30 * 1000;
const USE_STEP_MS = 60 * 1000;
const ACTIVE = ['starting', 'running'];

const NOT_SET_UP_MESSAGE = 'Doppio is not set up on this server: MODULE_DOPPIO_PATH is not set.';
const ROOT_MESSAGE = 'Doppio is not started by an MFF that runs as root.';
const LINK_MESSAGE = 'Before the first start, link your account on the server to your MFF user.';
const LOG_HINT = 'Its log is under .mff-doppio in your home folder on the server.';

const httpError = (status, message) => Object.assign(new Error(message), { status });

const basePathFor = (coreApi, id) => `${coreApi.apiBasePath}${manifest.mountPath}/sessions/${id}/proxy`;

// Is the process the row names still the one that was started?
function isRunningProcess(row) {
  const stat = row.pid ? doppioProcess.processStat(row.pid) : null;
  return !!stat && stat.startTime === row.pid_start && stat.pgrp === Number(row.pid);
}

function createDoppioServers(coreApi, options = {}) {
  const startupTimeoutMs = options.startupTimeoutMs || STARTUP_TIMEOUT_MS;
  // MODULE_DOPPIO_PATH; empty means Doppio is not set up on this server.
  const folder = String(options.folder || '').trim();
  const locks = new Map(); // owner id -> the last operation's promise
  const portCache = new Map(); // server id -> until
  const ownerCache = new Map(); // server id -> { allowed, until }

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

  // The user's own link code, made the first time it is asked for.
  async function linkCode(userId) {
    await query('INSERT IGNORE INTO doppio_account_links (owner_id, code) VALUES (?, ?)', [Number(userId), crypto.randomBytes(32).toString('hex')]);
    return (await query('SELECT code FROM doppio_account_links WHERE owner_id = ?', [Number(userId)]))[0].code;
  }

  // What the user runs, signed in to the server as themselves, to link it.
  const linkCommand = async userId => 'mkdir -p ~/.mff-doppio && chmod 700 ~/.mff-doppio && '
    + `echo ${await linkCode(userId)} >> ~/.mff-doppio/allow && chmod 600 ~/.mff-doppio/allow`;

  // Why no Doppio can be started for this user now, or null.
  async function blockReason(user) {
    if (process.getuid() === 0) return ROOT_MESSAGE;
    if (!folder) return NOT_SET_UP_MESSAGE;
    const install = await checkInstall(folder);
    const problem = install.ok ? doppioLauncher.installProblem() : install.error;
    if (problem) return `Doppio cannot be started on this server: ${problem}.`;
    if (!(await doppioLauncher.unixAccount(user.username))) {
      return `Doppio runs as your own account on the server, and there is no account named "${user.username}" on it.`;
    }
    try {
      const reply = await doppioLauncher.run(user.username, { action: 'linked', link: await linkCode(user.id) });
      return reply.linked ? null : LINK_MESSAGE;
    } catch (err) {
      return `Doppio cannot be started: ${err.message}.`;
    }
  }

  // One start, stop or check at a time for each user.
  function withLock(ownerId, work) {
    const key = Number(ownerId);
    const next = (locks.get(key) || Promise.resolve()).then(work, work);
    locks.set(key, next.catch(() => {}));
    return next;
  }

  const requestFor = row => ({ pid: Number(row.pid), pidStart: row.pid_start || '', basePath: basePathFor(coreApi, row.id) });

  // The server is over: its token and any ticket for it stop working.
  async function finish(row, state, message) {
    portCache.delete(Number(row.id));
    ownerCache.delete(Number(row.id));
    await query(
      'UPDATE doppio_servers SET state=?, last_error=?, port=NULL, port_inode=NULL, token=NULL, proxy_ticket=NULL, proxy_ticket_expires_at=NULL, ended_at=? WHERE id=?',
      [state, message || null, new Date(), row.id]
    );
    return getRow(row.id);
  }

  // Ends what is left of a server's process group and closes the row. Jobs Doppio
  // started run outside the group and carry on.
  async function end(row, state, message) {
    if (row.pid && row.unix_user && doppioProcess.groupAlive(row.pid)) {
      try {
        await doppioLauncher.run(row.unix_user, { action: 'stop', ...requestFor(row) });
      } catch (err) {
        console.warn(`doppio: could not end server ${row.id}: ${err.message}`);
        return finish(row, state, `${message ? `${message} ` : ''}Its process could not be ended and may still be running: ${err.message}.`);
      }
    }
    return finish(row, state, message);
  }

  // Brings a row up to date with the process it names.
  async function refresh(row) {
    if (!row || !ACTIVE.includes(row.state)) return row;
    const starting = row.state === 'starting';
    if (row.pid && !isRunningProcess(row)) {
      return starting
        ? end(row, 'failed', `Doppio exited before it was ready. ${LOG_HINT}`)
        : end(row, 'stopped', 'Doppio is no longer running.');
    }
    if (!starting) return row;
    if (row.pid) {
      try {
        const reply = await doppioLauncher.run(row.unix_user, { action: 'status', ...requestFor(row), token: row.token });
        if (reply.ready) {
          await query("UPDATE doppio_servers SET state='running', port=?, port_inode=?, last_used_at=? WHERE id=? AND state='starting'",
            [reply.port, String(reply.inode), new Date(), row.id]);
          return getRow(row.id);
        }
      } catch (err) {
        console.warn(`doppio: could not check server ${row.id}: ${err.message}`);
      }
    }
    if (Date.now() - new Date(row.started_at).getTime() > startupTimeoutMs) {
      return end(row, 'failed', `Doppio did not become ready in time. ${LOG_HINT}`);
    }
    return row;
  }

  // The user's newest server, up to date; null if they never had one.
  const current = ownerId => withLock(ownerId, async () => refresh(await latestFor(ownerId)));

  async function launch(row, username, link) {
    const token = crypto.randomBytes(32).toString('hex');
    const basePath = basePathFor(coreApi, row.id);
    const reply = await doppioLauncher.run(username, { action: 'start', folder, token, basePath, link });
    try {
      await query('UPDATE doppio_servers SET work_dir=?, token=?, pid=?, pid_start=? WHERE id=?',
        [reply.dir, token, reply.pid, reply.pidStart, row.id]);
    } catch (err) {
      // Nothing would know of it any more.
      await doppioLauncher.run(username, { action: 'stop', pid: reply.pid, pidStart: reply.pidStart, basePath }).catch(() => {});
      throw err;
    }
  }

  // Starts the user's server, or returns the one already up.
  function start(user) {
    return withLock(user.id, async () => {
      const existing = await refresh(await latestFor(user.id));
      const reason = await blockReason(user);
      if (reason) throw httpError(403, reason);
      if (existing && ACTIVE.includes(existing.state)) {
        if (existing.unix_user === user.username) return existing;
        await end(existing, 'stopped', 'Stopped because your user name changed.');
      }
      const account = await doppioLauncher.unixAccount(user.username);

      const inserted = await query(
        "INSERT INTO doppio_servers (owner_id, unix_user, unix_uid, state, work_dir, started_at) VALUES (?, ?, ?, 'starting', '', ?)",
        [user.id, account.name, account.uid, new Date()]);
      const row = await getRow(inserted.insertId);
      try {
        await launch(row, account.name, await linkCode(user.id));
      } catch (err) {
        console.warn(`doppio: could not start Doppio for user ${user.id}: ${err.message}`);
        return finish(row, 'failed', `Doppio could not be started: ${err.message}`);
      }
      return getRow(row.id);
    });
  }

  const stop = (ownerId, message) => withLock(ownerId, async () => {
    const row = await latestFor(ownerId);
    return row && ACTIVE.includes(row.state) ? end(row, 'stopped', message) : row;
  });

  // Everybody's servers that are up, each brought up to date.
  async function activeServers() {
    const rows = await activeRows();
    const fresh = await Promise.all(rows.map(row => withLock(row.owner_id, async () => refresh(await getRow(row.id)))
      .catch(err => {
        console.warn(`doppio: could not check server ${row.id}: ${err.message}`);
        return row;
      })));
    return fresh.filter(row => row && ACTIVE.includes(row.state));
  }

  // Stops that one server, whoever's it is - never a later one of the same user.
  // Null when there is no such server.
  async function stopServer(id, message) {
    const row = await getRow(id);
    if (!row) return null;
    return withLock(row.owner_id, async () => {
      const fresh = await getRow(id);
      return fresh && ACTIVE.includes(fresh.state) ? end(fresh, 'stopped', message) : fresh;
    });
  }

  // May this server still be used: is Doppio still set up, its owner still the
  // account it runs as, able to sign in and given the module? Asked for every
  // proxied request, so the answer is reused for a short while. (core also
  // applies module access to those requests itself.)
  async function ownerMayUse(row) {
    const key = Number(row.id);
    const cached = ownerCache.get(key);
    if (cached && cached.until > Date.now()) return cached.allowed;
    let allowed = false;
    const user = folder && (await coreApi.listUsers()).find(u => Number(u.id) === Number(row.owner_id));
    if (user && user.username === row.unix_user && user.status !== 'inactive' && user.account_type !== 'no_login' && !user.registration_pending) {
      const roles = await coreApi.getUserRoles({ id: Number(row.owner_id) });
      allowed = typeof coreApi.getModulesForUser !== 'function'
        || (await coreApi.getModulesForUser({ id: Number(user.id), username: user.username, email: user.email, group_id: user.group_id, roles }))
          .some(module => module.id === manifest.id);
    }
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
    if (!isRunningProcess(row) || !doppioProcess.stillListening(Number(row.port), row.unix_uid, row.port_inode)) {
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
    ownerCache.delete(Number(fresh.id));
    if (!(await ownerMayUse(fresh))) {
      await end(fresh, 'stopped', 'Stopped because Doppio may no longer be run for this account.');
      return;
    }
    const hours = Number(settings.idleStopHours);
    if (!hours || fresh.state !== 'running') return;
    if (Date.now() - new Date(fresh.last_used_at || fresh.started_at).getTime() < hours * 3600 * 1000) return;
    const reply = await doppioLauncher.run(fresh.unix_user, { action: 'jobs', ...requestFor(fresh) });
    if (reply.jobs > 0) return;
    await end(fresh, 'stopped', `Stopped after ${hours === 1 ? '1 hour' : `${hours} hours`} without use.`);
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

  return { loadSettings, blockReason, linkCommand, getRow, current, start, stop, activeServers, stopServer, sweep, startSweeping, ownerMayUse, forgetOwners, forwardPort, noteUse };
}

module.exports = { createDoppioServers, AUTH_COOKIE, NOT_SET_UP_MESSAGE, ROOT_MESSAGE, LINK_MESSAGE };

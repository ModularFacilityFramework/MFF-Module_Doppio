// The one way this module acts as another account: sudo runs the root-owned copy
// of launcher/doppio-launch as the MFF user's own account, with no arguments and
// the request on standard input. The backend cannot read or signal that
// account's processes itself.
const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');

// Must match the sudo rule (launcher/sudoers.example). Fixed on purpose: no
// setting can point sudo at another program. Only tests change these.
const LAUNCH = {
  sudo: '/usr/bin/sudo',
  launcher: '/usr/local/libexec/mff-doppio/doppio-launch',
  owner: 0
};
// The installed copy must speak this version (PROTOCOL in the launcher).
const PROTOCOL = 1;
const TIMEOUT_MS = 60 * 1000;
const ACCOUNT_CACHE_MS = 60 * 1000;
const MAX_OUTPUT = 64 * 1024;
// A plain account name. Anything else (sudo reads "#0" as root, id reads a
// number as one) is never looked up or passed to sudo.
const ACCOUNT_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

const accounts = new Map(); // name -> { found, until }

function idOf(flag, name) {
  return new Promise(resolve => {
    childProcess.execFile('/usr/bin/id', [flag, '--', name], { timeout: 10000, env: { LANG: 'C.UTF-8' } },
      (err, stdout) => resolve(err ? null : stdout.trim()));
  });
}

// { name, uid } of the account on this server with exactly this name, or null.
async function unixAccount(name) {
  if (typeof name !== 'string' || !ACCOUNT_NAME.test(name)) return null;
  const cached = accounts.get(name);
  if (cached && cached.until > Date.now()) return cached.found;
  const [real, uid] = await Promise.all([idOf('-un', name), idOf('-u', name)]);
  const found = real === name && /^\d+$/.test(uid || '') && Number(uid) > 0 ? { name, uid: Number(uid) } : null;
  accounts.set(name, { found, until: Date.now() + ACCOUNT_CACHE_MS });
  return found;
}

// Why the installed launcher cannot be used, or null.
function installProblem() {
  const { launcher, owner } = LAUNCH;
  for (const target of [launcher, path.dirname(launcher)]) {
    let stat;
    try {
      stat = fs.lstatSync(target);
    } catch (err) {
      return `the launcher is not installed (${launcher})`;
    }
    if (stat.uid !== owner || stat.mode & 0o022) return `${target} must belong to root, with nobody else able to change it`;
    if (target === launcher && !(stat.isFile() && stat.mode & 0o001)) return `${launcher} must be a program every account can run`;
  }
  return null;
}

function failureText(username, stderr) {
  if (/a password is required|a terminal is required|is not allowed to|not in the sudoers|may not run sudo/i.test(stderr)) {
    return `MFF is not allowed to run Doppio as "${username}": the sudo rule is missing or does not cover this account`;
  }
  return 'the launcher could not be run (the backend log says why)';
}

// Runs one request as username. Resolves with the launcher's reply; rejects with
// an Error whose message can be shown to that user.
function run(username, request) {
  return new Promise((resolve, reject) => {
    if (!ACCOUNT_NAME.test(String(username))) {
      reject(new Error('not a usable account name'));
      return;
    }
    const child = childProcess.spawn(LAUNCH.sudo, ['-n', '-u', username, '--', LAUNCH.launcher],
      { cwd: '/', env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['pipe', 'pipe', 'pipe'] });
    const output = { stdout: '', stderr: '' };
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    ['stdout', 'stderr'].forEach(name => child[name].on('data', data => {
      if (output[name].length < MAX_OUTPUT) output[name] += data;
    }));
    child.on('error', err => {
      clearTimeout(timer);
      console.warn(`doppio: could not run ${LAUNCH.sudo}: ${err.message}`);
      reject(new Error(failureText(username, '')));
    });
    child.on('close', code => {
      clearTimeout(timer);
      let reply = null;
      try {
        reply = JSON.parse(output.stdout.trim().split('\n').pop());
      } catch (err) { /* sudo's own refusal, or the launcher died */ }
      if (!reply) {
        console.warn(`doppio: the launcher gave no reply for ${username} (exit ${code}): ${output.stderr.trim().slice(0, 500)}`);
        reject(new Error(failureText(username, output.stderr)));
      } else if (reply.protocol !== PROTOCOL) {
        reject(new Error('the installed launcher does not match this version of the module: install the new copy'));
      } else if (!reply.ok) {
        reject(new Error(String(reply.error)));
      } else {
        resolve(reply);
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ ...request, user: username }));
  });
}

module.exports = { LAUNCH, PROTOCOL, ACCOUNT_NAME, unixAccount, installProblem, run };

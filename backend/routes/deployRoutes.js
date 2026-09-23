// Explicit, role-gated "pull latest + rebuild" for the embedded app's
// already-existing checkout at PANDDA2INSPECT_APP_DIR - this module never
// performs the first clone (see config/pandda2InspectConfig.js), only
// updates one that's already there.
//
// Every process this route spawns uses child_process.spawnSync with a
// fixed argv array - never a shell string. This is deliberate: an earlier
// version used exec() with an admin-configurable command string, which is
// the same vulnerability *class* as a command-injection bug this
// codebase's own security audit already found and fixed in
// emailService.js's sendLocalMail. spawnSync + real argv, same discipline
// core's own modulesManagementRoutes.js already uses for its own
// `git clone`/`git pull`, removes that class of bug entirely - there is no
// shell to inject into.
//
// Triggering a rebuild from an HTTP route at all is a deliberate departure
// from core's own convention (core only ever surfaces a rebuild/restart as
// a copy-pasteable command for a human to run themselves) - a known,
// intentional choice for this module's own remote-dev workflow, not
// something core was asked to endorse.
const express = require('express');
const path = require('path');
const { spawnSync } = require('child_process');
const manifest = require('../../module.manifest.json');
const resolvePandda2InspectConfig = require('../config/pandda2InspectConfig');

function buildAuthenticatedUrl(gitlabUrl, token) {
  const url = new URL(gitlabUrl);
  url.username = 'oauth2';
  url.password = token;
  return url.toString();
}

// spawnSync inherits this backend's own process.env by default - including
// NODE_ENV=production (set in mff-core's own App_backend/.env, since this
// module's backend runs inside that same process). npm treats
// NODE_ENV=production as an implicit --omit=dev, silently skipping every
// devDependency - which is exactly where a Vite/TypeScript app's own build
// tooling (typescript, vite, @vitejs/plugin-react, ...) lives. Confirmed
// live: `npm run build` failed with `tsc: not found` because of this.
// buildEnv strips NODE_ENV for these spawned processes only - this
// module's own process.env (and mff-core's) is untouched.
const buildEnv = { ...process.env };
delete buildEnv.NODE_ENV;

function runStep(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env: buildEnv, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const combined = `${result.stdout || ''}${result.stderr || ''}${result.error ? result.error.message : ''}`;
  return { success: !result.error && result.status === 0, output: combined };
}

// host+path, lowercased, no scheme/credentials/.git suffix - comparable
// regardless of whether a remote is written as SSH (git@host:group/repo.git)
// or HTTPS (https://user:pass@host/group/repo.git).
function normalizeRepoPath(url) {
  const stripped = url.trim().replace(/\.git$/i, '');
  const sshMatch = stripped.match(/^[^@\s]+@([^:]+):(.+)$/);
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2]}`.toLowerCase();
  try {
    const parsed = new URL(stripped);
    return `${parsed.host}${parsed.pathname}`.replace(/^\/+/, '').toLowerCase();
  } catch {
    return stripped.toLowerCase();
  }
}

// We've never verified PANDDA2INSPECT_APP_DIR actually holds the expected
// app before running git pull/npm build against it - this is a cheap check
// against silently rebuilding the wrong checkout. Only ever reads the
// existing 'origin' remote (spawnSync, fixed argv) - never writes anything.
function validateAppDir(appDir, gitlabUrl) {
  const remote = runStep('git', ['remote', 'get-url', 'origin'], appDir);
  if (!remote.success) {
    return { valid: false, message: `PANDDA2INSPECT_APP_DIR does not look like a git checkout with an 'origin' remote: ${remote.output}` };
  }
  const actualUrl = remote.output.trim();
  if (gitlabUrl && normalizeRepoPath(actualUrl) !== normalizeRepoPath(gitlabUrl)) {
    return {
      valid: false,
      message: `PANDDA2INSPECT_APP_DIR's origin remote (${actualUrl}) does not match PANDDA2INSPECT_GITLAB_URL (${gitlabUrl}) - refusing to pull/build what may be the wrong checkout.`
    };
  }
  return { valid: true, message: `Checkout origin: ${actualUrl}` };
}

// The authenticated URL embeds the token in plain text - never let it reach
// the audit log or the API response (git itself often echoes the remote
// URL back in its own error output on a failed pull).
function redactToken(text, token) {
  if (!text || !token) return text;
  return text.split(token).join('***');
}

module.exports = function buildRouter(coreApi) {
  const router = express.Router();

  // POST /api/pandda2inspect/deploy - developer/administrator only
  router.post('/deploy', coreApi.authenticateToken, coreApi.checkRole(['developer', 'administrator']), async (req, res) => {
    const { appDir, gitlabUrl, gitlabToken } = resolvePandda2InspectConfig(coreApi);
    if (!appDir) return res.status(400).json({ error: 'PANDDA2INSPECT_APP_DIR is not configured' });

    const validation = validateAppDir(appDir, gitlabUrl);
    let success = validation.valid;
    let output = `${validation.message}\n`;

    if (success) {
      const pullArgs = ['pull'];
      if (gitlabUrl && gitlabToken) pullArgs.push(buildAuthenticatedUrl(gitlabUrl, gitlabToken));

      // apiBasePath is deployment-specific (e.g. this deployment's is
      // "/pandda2-inspect/mff-api", not a fixed default) - computed fresh
      // per deploy so the same build command self-corrects for wherever
      // it's actually running, matching what backend/index.js serves the
      // result at (router.use('/app', ...)). tsc/vite run as two explicit
      // steps (not `npm run build`, a compound "tsc -b && vite build"
      // script) so --base only ever reaches vite, never tsc.
      const computedBase = `${coreApi.apiBasePath}${manifest.mountPath}/app/`;
      const tscBin = path.join(appDir, 'node_modules', '.bin', 'tsc');
      const viteBin = path.join(appDir, 'node_modules', '.bin', 'vite');

      const steps = [
        () => runStep('git', pullArgs, appDir),
        () => runStep('npm', ['ci'], appDir),
        () => runStep(tscBin, ['-b'], appDir),
        () => runStep(viteBin, ['build', `--base=${computedBase}`], appDir)
      ];

      for (const step of steps) {
        const result = step();
        output += result.output;
        if (!result.success) { success = false; break; }
      }
    }
    output = redactToken(output, gitlabToken);

    const conn = await coreApi.pool.getConnection();
    try {
      await conn.query(
        'INSERT INTO pandda2inspect_deploy_log (triggered_by, success, output) VALUES (?, ?, ?)',
        [req.user.id, success ? 1 : 0, output]
      );
    } finally {
      conn.release();
    }

    res.status(success ? 200 : 500).json({ success, output });
  });

  return router;
};

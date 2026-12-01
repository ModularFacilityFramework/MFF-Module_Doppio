// Checks the Doppio folder the server is set up with (MODULE_DOPPIO_PATH), so
// that a mistake is told to whoever wants to start Doppio. The launcher makes its
// own check, against the folder root allows, before it runs anything.
const fs = require('fs');
const path = require('path');

const PROGRAM = ['app', 'doppio-web'];

// Returns { ok: true, program } or { ok: false, error }.
async function checkInstall(installDir, { uid = process.getuid() } = {}) {
  const fail = error => ({ ok: false, error });
  if (!path.isAbsolute(installDir)) return fail('MODULE_DOPPIO_PATH must be a full path');
  let program;
  try {
    program = await fs.promises.realpath(path.join(installDir, ...PROGRAM));
  } catch (err) {
    return fail(`There is no ${PROGRAM.join('/')} in the Doppio folder`);
  }
  for (let current = program; ; current = path.dirname(current)) {
    const stat = await fs.promises.stat(current).catch(() => null);
    if (!stat) return fail(`Cannot look at ${current}`);
    if (stat.uid !== 0 && stat.uid !== uid) return fail(`${current} belongs to another account`);
    if (stat.mode & 0o022) return fail(`${current} can be changed by other accounts`);
    // Every user's own account runs it.
    if (current === program && !(stat.isFile() && stat.mode & 0o001)) return fail('doppio-web is not a program every account can run');
    if (current !== program && !(stat.mode & 0o001)) return fail(`${current} cannot be entered by other accounts`);
    if (current === path.dirname(current)) return { ok: true, program };
  }
}

module.exports = { checkInstall };

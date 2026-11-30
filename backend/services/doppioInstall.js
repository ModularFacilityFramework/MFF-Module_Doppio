// Checks the Doppio folder chosen in Doppio setup before the backend's account
// runs anything from it: app/doppio-web and every folder above it must belong to
// root or to that account, with nobody else able to write them, and it must not
// be among the MFF workspaces (files there arrive through the web).
const fs = require('fs');
const path = require('path');

const PROGRAM = ['app', 'doppio-web'];

const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);

// Returns { ok: true, program } or { ok: false, error }.
async function checkInstall(installDir, { uid = process.getuid(), forbidden = [] } = {}) {
  const fail = error => ({ ok: false, error });
  if (!installDir) return fail('No Doppio folder is set');
  if (!path.isAbsolute(installDir)) return fail('The Doppio folder must be a full path');
  let program;
  try {
    program = await fs.promises.realpath(path.join(installDir, ...PROGRAM));
  } catch (err) {
    return fail(`There is no ${PROGRAM.join('/')} in the Doppio folder`);
  }
  for (const folder of forbidden) {
    const real = await fs.promises.realpath(folder).catch(() => path.resolve(folder));
    if (isInside(program, real)) return fail('Doppio must not be inside the MFF workspaces');
  }
  for (let current = program; ; current = path.dirname(current)) {
    const stat = await fs.promises.stat(current).catch(() => null);
    if (!stat) return fail(`Cannot look at ${current}`);
    if (stat.uid !== 0 && stat.uid !== uid) return fail(`${current} belongs to another account`);
    if (stat.mode & 0o022) return fail(`${current} can be changed by other accounts`);
    if (current === program && !(stat.isFile() && (stat.mode & 0o100))) return fail('doppio-web is not a program that can be run');
    if (current === path.dirname(current)) return { ok: true, program };
  }
}

module.exports = { checkInstall };

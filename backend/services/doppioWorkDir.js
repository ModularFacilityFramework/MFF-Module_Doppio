// The folders a user's Doppio server works in, under their MFF workspace:
//   config/   a settings home of its own, so Doppio never opens or changes the
//             project and settings the account already has
//   project/  the Doppio project the server starts on
//   runtime/  for the account only (Doppio writes its token there)
// The workspace is not to be trusted: a link planted in it must not make the
// backend read or write somewhere else.
const fs = require('fs');
const path = require('path');

const SERVER_FOLDER = 'doppio-server';
// Doppio reads its settings from this one place, checked against Doppio 1.6.0b1.
const SETTINGS_PATH = ['ccpem', 'doppio', 'doppio-config'];
const SETTINGS_FILE = 'app-settings.json';

// Doppio's own template defaults.
const templateSettings = projectDirectory => ({
  apiCheckTimeoutMs: 1000,
  knownProjects: [projectDirectory],
  maxResultSizeMB: 100,
  projectDirectory,
  suggestHiddenFilesAsInput: false,
  themeFile: 'doppio_default.json'
});

// Creates the folder if needed and refuses one that is a link or not a folder.
async function ownFolder(folder, mode = 0o755) {
  await fs.promises.mkdir(folder, { mode }).catch(err => { if (err.code !== 'EEXIST') throw err; });
  if (!(await fs.promises.lstat(folder)).isDirectory()) throw new Error(`${path.basename(folder)} in the Doppio folder of your workspace is a link or not a folder`);
}

// Links everything in `from` into `into`, except the entry named `except`.
async function linkOthers(from, into, except) {
  const names = await fs.promises.readdir(from).catch(err => { if (err.code === 'ENOENT') return []; throw err; });
  for (const name of names) {
    if (name === except) continue;
    await fs.promises.symlink(path.join(from, name), path.join(into, name)).catch(err => { if (err.code !== 'EEXIST') throw err; });
  }
}

// On the first start only: the account's own Doppio settings are copied, apart
// from the two that name projects. Afterwards the file is Doppio's to change, so
// projects added in Doppio are still there next time.
async function prepareSettings(settingsDir, accountSettingsDir, projectDirectory) {
  const target = path.join(settingsDir, SETTINGS_FILE);
  if (await fs.promises.lstat(target).then(() => true, () => false)) return;
  let copied = {};
  for (const name of await fs.promises.readdir(accountSettingsDir).catch(() => [])) {
    const source = path.join(accountSettingsDir, name);
    if (!(await fs.promises.stat(source).catch(() => null))?.isFile()) continue;
    if (name === SETTINGS_FILE) {
      try {
        copied = JSON.parse(await fs.promises.readFile(source, 'utf8'));
      } catch (err) { /* unreadable: the template is used */ }
    } else {
      await fs.promises.writeFile(path.join(settingsDir, name), await fs.promises.readFile(source), { flag: 'wx' }).catch(err => { if (err.code !== 'EEXIST') throw err; });
    }
  }
  const template = templateSettings(projectDirectory);
  const merged = { ...template, ...copied, projectDirectory, knownProjects: template.knownProjects };
  await fs.promises.writeFile(target, JSON.stringify(merged, null, 2), { mode: 0o600, flag: 'wx' });
}

// Returns the folders' paths. accountConfigHome is the account's ~/.config.
async function prepareWorkDir(workspacePath, accountConfigHome) {
  const workDir = path.join(workspacePath, SERVER_FOLDER);
  await ownFolder(workDir);
  const dirs = {
    workDir,
    configHome: path.join(workDir, 'config'),
    projectDir: path.join(workDir, 'project'),
    runtimeDir: path.join(workDir, 'runtime'),
    logFile: path.join(workDir, 'doppio-web.log')
  };
  await ownFolder(dirs.configHome);
  await ownFolder(dirs.projectDir);
  await ownFolder(dirs.runtimeDir, 0o700);
  await fs.promises.chmod(dirs.runtimeDir, 0o700);
  let settingsDir = dirs.configHome;
  for (const part of SETTINGS_PATH) {
    settingsDir = path.join(settingsDir, part);
    await ownFolder(settingsDir);
  }
  await linkOthers(accountConfigHome, dirs.configHome, SETTINGS_PATH[0]);
  await linkOthers(path.join(accountConfigHome, SETTINGS_PATH[0]), path.join(dirs.configHome, SETTINGS_PATH[0]), SETTINGS_PATH[1]);
  await prepareSettings(settingsDir, path.join(accountConfigHome, ...SETTINGS_PATH), dirs.projectDir);
  return dirs;
}

module.exports = { prepareWorkDir };

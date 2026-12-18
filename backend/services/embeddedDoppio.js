// Shows each person's own Doppio inside MFF through core's shared embedded
// program (coreApi.createEmbeddedApp, path mode): core signs the person in,
// keeps the cookies Doppio sets, and forwards every request of the Doppio page
// to that person's own doppio-web on 127.0.0.1. This module adds three things:
// which Doppio (the signed-in person's own, never another's), Doppio's own
// token (held here, never sent to a browser), and the day-month-year dates.
const { OWN_USER_MESSAGE, actsForUser } = require('./ownUser');
const { AUTH_COOKIE } = require('./doppioServers');
const doppioDates = require('./doppioDates');

const PATH = '/app';
const NOT_RUNNING_MESSAGE = 'Doppio is not running. Start it first.';
const MAY_NOT_MESSAGE = 'Doppio may no longer be run for your account';

const refuse = (status, message) => Object.assign(new Error(message), { status });

module.exports = function createEmbeddedDoppio(coreApi, router, servers) {
  // The person's running Doppio, from what was last looked at.
  function liveOf(user) {
    const live = user && servers.liveFor(user.id);
    if (!live) throw refuse(409, NOT_RUNNING_MESSAGE);
    return live;
  }

  return coreApi.createEmbeddedApp({
    router,
    path: PATH,
    label: 'Doppio',
    // doppio-web is started with no base address of its own: core strips the
    // proxy path, and moves what Doppio addresses at its root under it.
    rootPaths: '*',
    cookies: 'hold',
    websocket: false,
    // Once for each time Doppio is opened: look the person's server up again.
    async prepare({ user, req }) {
      if (actsForUser(req)) throw refuse(403, OWN_USER_MESSAGE);
      const row = await servers.current(user.id);
      if (!row || row.state !== 'running') throw refuse(409, NOT_RUNNING_MESSAGE);
      if (!(await servers.ownerMayUse(row))) throw refuse(403, MAY_NOT_MESSAGE);
      return {};
    },
    target: ({ user }) => `http://127.0.0.1:${liveOf(user).port}`,
    // Doppio's only sign-in is its own token, which only this module knows.
    upstream({ user }) {
      const { row } = liveOf(user);
      servers.noteUse(row).catch(err => console.warn(`doppio: could not note the use of server ${row.id}: ${err.message}`));
      return { cookies: { [AUTH_COOKIE]: row.token } };
    },
    injectScript: () => doppioDates.pageScript()
  });
};

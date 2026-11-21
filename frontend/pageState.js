// Per-user, reload-surviving page state - the single place this module gets
// it from, so switching to mff-core's shared page-state helper (CLAUDE.md,
// "Page state persistence") is a change to this file only: no component
// imports anything else for persistence.
//
// Interim implementation: browser localStorage, keyed by module + user id +
// state key. It survives leaving the page, reloading and logging out (core
// does not clear it); it is per browser, not per account across devices -
// the core helper is expected to replace that.
const PREFIX = 'mff:doppio:';

function storageKey(userId, key) {
  return `${PREFIX}${userId}:${key}`;
}

export function readPageState(userId, key, fallback) {
  if (userId === undefined || userId === null) return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey(userId, key));
    return raw === null ? fallback : JSON.parse(raw);
  } catch (err) {
    return fallback;
  }
}

export function writePageState(userId, key, value) {
  if (userId === undefined || userId === null) return;
  try {
    if (value === undefined || value === null) window.localStorage.removeItem(storageKey(userId, key));
    else window.localStorage.setItem(storageKey(userId, key), JSON.stringify(value));
  } catch (err) {
    // storage full/blocked: state just won't persist, the page still works
  }
}

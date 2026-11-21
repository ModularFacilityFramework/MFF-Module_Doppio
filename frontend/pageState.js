// Per-user, reload-surviving page state (CLAUDE.md, "Page state persistence").
// Thin wrapper over core's coreApi.usePageState so every component gets it from
// one place. Key names must start with this module's id, e.g. 'doppio.page.what'.
// On an older core without coreApi.usePageState it degrades to plain useState
// (nothing persisted, nothing broken). core's presence of the hook never changes
// during a session, so the hook order stays stable.
import { useState } from 'react';

function useLocalFallback(key, defaultValue) {
  const [value, setValue] = useState(defaultValue);
  return [value, setValue, () => setValue(defaultValue)];
}

export function usePageState(coreApi, key, defaultValue, validate) {
  const hook = typeof coreApi.usePageState === 'function' ? coreApi.usePageState : useLocalFallback;
  return hook(key, defaultValue, validate);
}

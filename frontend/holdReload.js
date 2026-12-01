// Holds off core's automatic page reload after an update while a reload would
// lose something page state does not keep (docs/MFF-Core_module-core-api.md,
// "Automatic reload after an update"). An older core without the hook never
// reloads a page by itself, so there is nothing to hold. core's presence of the
// hook never changes during a session, so the hook order stays stable.
const noHold = () => {};

export function useHoldReload(coreApi, active, reason) {
  const hook = typeof coreApi.useHoldReload === 'function' ? coreApi.useHoldReload : noHold;
  hook(active, reason);
}

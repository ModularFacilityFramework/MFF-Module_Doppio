// Drop anything in a saved draft that no longer exists (a removed page or role)
// so a stale draft never errors; a draft identical to the server copy is no draft.
export function sanitizeDraft(draft, pages, roles, serverAccess) {
  if (!draft || typeof draft !== 'object') return null;
  const clean = {};
  pages.forEach(page => {
    const saved = Array.isArray(draft[page.key]) ? draft[page.key] : (serverAccess[page.key] || []);
    clean[page.key] = roles.filter(role => saved.includes(role));
  });
  const same = pages.every(page => {
    const server = serverAccess[page.key] || [];
    return clean[page.key].length === server.length && clean[page.key].every(role => server.includes(role));
  });
  return same ? null : clean;
}

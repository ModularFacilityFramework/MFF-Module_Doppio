// Every date this module shows is day month year (CLAUDE.md, user's order of
// 30/11/2026). A stand-in until core's shared date formatter is announced; built
// from the date's own parts so no browser or locale setting can change the order.
const twoDigits = number => String(number).padStart(2, '0');

// dd/MM/yyyy HH:mm in the viewer's time zone. An empty or unreadable value shows
// nothing, never the raw text (which would be year first).
export function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = `${twoDigits(date.getDate())}/${twoDigits(date.getMonth() + 1)}/${date.getFullYear()}`;
  return `${day} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

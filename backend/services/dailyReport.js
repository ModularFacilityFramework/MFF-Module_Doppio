// Doppio's part of MFF's daily report (coreApi.registerDailyReport, core
// v0.1.379): how many people used Doppio in the day, and the starts that failed.
// Read from what MFF records (doppio_servers: each time a user's Doppio is
// started and ends) and nothing else. Nobody is named.
const MAX_ITEMS = 10;
const LINK = { label: 'Open Doppio', path: '/dashboard?tab=doppio' };

const twoDigits = number => String(number).padStart(2, '0');
// Dates in text are day month year.
const dayAndTime = date => `${twoDigits(date.getDate())}/${twoDigits(date.getMonth() + 1)}/${date.getFullYear()} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

module.exports = function createDailyReport(coreApi) {
  // The day is from `from` up to, not including, `to`.
  return async function build({ from, to }) {
    const conn = await coreApi.pool.getConnection();
    let used;
    let failed;
    try {
      // Someone used Doppio in the day when theirs was up during it and was
      // last used in it or since (only the latest use is recorded).
      used = await conn.query(
        "SELECT COUNT(DISTINCT owner_id) AS people FROM doppio_servers WHERE state <> 'failed' AND started_at < ? AND (ended_at IS NULL OR ended_at >= ?) AND last_used_at >= ?",
        [to, from, from]);
      failed = await conn.query(
        "SELECT ended_at FROM doppio_servers WHERE state = 'failed' AND ended_at >= ? AND ended_at < ? ORDER BY ended_at, id",
        [from, to]);
    } finally {
      conn.release();
    }

    const people = Number(used[0].people);
    if (!people && !failed.length) return null;

    let who = 'Nobody';
    if (people) who = people === 1 ? '1 person' : `${people} people`;

    return {
      light: failed.length ? 'watch' : 'ok',
      sentence: `${who} used Doppio.`,
      needs: failed.slice(-MAX_ITEMS).map(row => ({ text: `Doppio failed to start (${dayAndTime(new Date(row.ended_at))}).`, link: LINK }))
    };
  };
};

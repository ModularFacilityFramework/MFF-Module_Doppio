// Doppio's part of MFF's daily report (coreApi.registerDailyReport, core
// v0.1.379). MFF records each time a user's Doppio is started and ends
// (doppio_servers), not the jobs run inside it, so it is Doppio sessions that
// are counted here. Nobody is named.
const GRAPH_DAYS = 14;
const MAX_ITEMS = 10;
const LINK = { label: 'Open Doppio', path: '/dashboard?tab=doppio' };

const twoDigits = number => String(number).padStart(2, '0');
// The graph's labels: the day in server time, in the form core asks for.
const dayKey = date => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
// Dates in text are day month year.
const dayAndTime = date => `${twoDigits(date.getDate())}/${twoDigits(date.getMonth() + 1)}/${date.getFullYear()} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

module.exports = function createDailyReport(coreApi) {
  // The day is from `from` up to, not including, `to`.
  return async function build({ from, to }) {
    const days = Array.from({ length: GRAPH_DAYS }, (_, i) =>
      dayKey(new Date(from.getFullYear(), from.getMonth(), from.getDate() - (GRAPH_DAYS - 1 - i))));
    const since = new Date(from.getFullYear(), from.getMonth(), from.getDate() - (GRAPH_DAYS - 1));

    const conn = await coreApi.pool.getConnection();
    let rows;
    try {
      rows = await conn.query(
        'SELECT state, started_at, ended_at FROM doppio_servers WHERE started_at < ? AND (started_at >= ? OR ended_at IS NULL OR ended_at >= ?) ORDER BY started_at, id',
        [to, since, from]);
    } finally {
      conn.release();
    }

    const sessions = rows.map(row => ({
      state: row.state,
      started: new Date(row.started_at),
      ended: row.ended_at ? new Date(row.ended_at) : null
    }));
    const endedInDay = state => sessions.filter(s => s.state === state && s.ended && s.ended >= from && s.ended < to);
    const stopped = endedInDay('stopped').length;
    const failed = endedInDay('failed').sort((a, b) => a.ended - b.ended);
    const running = sessions.filter(s => s.started < to && (!s.ended || s.ended >= to)).length;
    if (!stopped && !failed.length && !running) return null;

    const perDay = wanted => days.map(day => sessions.filter(s => dayKey(s.started) === day && wanted(s)).length);

    return {
      light: failed.length ? 'watch' : 'ok',
      sentence: `Doppio sessions: ${stopped} finished, ${failed.length} failed to start, ${running} still running at the end of the day.`,
      needs: failed.slice(-MAX_ITEMS).map(s => ({ text: `A Doppio session failed to start (${dayAndTime(s.ended)}).`, link: LINK })),
      figures: [
        { label: 'Finished', value: stopped },
        { label: 'Failed to start', value: failed.length },
        { label: 'Still running', value: running }
      ],
      links: [LINK],
      graph: {
        type: 'bars',
        title: 'Doppio sessions started per day',
        labels: days,
        series: [
          { name: 'Started', values: perDay(s => s.state !== 'failed') },
          { name: 'Failed to start', values: perDay(s => s.state === 'failed'), bad: true }
        ]
      }
    };
  };
};

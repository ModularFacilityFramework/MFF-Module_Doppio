// Every date the user sees is day month year (CLAUDE.md, user's order of
// 30/11/2026), doppio-web's own interface included. That interface is CCP-EM's
// installed software, so nothing there is edited: core's embedded program runs
// this script ahead of its own, and the browser's three locale date methods
// then answer day month year (used by its Mol* and Moorhen viewers and its data
// grid). Dates inside the text that Pipeliner and its programs write are shown as
// they are written.

// Runs in the browser (sent as its own source text), so it must stay
// self-contained. Only dates are affected; numbers keep their own toLocaleString.
function installDayMonthYear(DateType) {
  const two = number => String(number).padStart(2, '0');
  const day = date => `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
  const clock = date => `${two(date.getHours())}:${two(date.getMinutes())}`;
  const define = (name, format) => {
    Object.defineProperty(DateType.prototype, name, {
      configurable: true,
      writable: true,
      value(locales, options) {
        return Number.isNaN(this.getTime()) ? 'Invalid Date' : format(this, options);
      }
    });
  };
  define('toLocaleDateString', date => day(date));
  define('toLocaleString', date => `${day(date)} ${clock(date)}`);
  // Asked for a time, but some callers add the day, month or year to it.
  define('toLocaleTimeString', (date, options) => (
    options && (options.year || options.month || options.day) ? `${day(date)} ${clock(date)}` : clock(date)
  ));
}

// The script core serves to every Doppio page (injectScript).
const pageScript = () => `(${installDayMonthYear})(Date);`;

module.exports = { pageScript };

const number = new Intl.NumberFormat('en-IN');
const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const formatNumber = (value) => number.format(value);

/** "1 guest", "4 guests". */
export const count = (n, noun, plural = `${noun}s`) => `${formatNumber(n)} ${n === 1 ? noun : plural}`;

/** A day without a time, such as the date of the wedding. @param {string} day  `YYYY-MM-DD` */
export const formatDay = (day) => dayFormat.format(new Date(`${day}T00:00:00Z`));

/** @param {string} isoTime */
export const formatTime = (isoTime) => timeFormat.format(new Date(isoTime));

/** @param {number} share  From 0 to 1. */
export const formatPercent = (share) => `${Math.round(share * 100)}%`;

/**
 * A share of guests that stayed. It rounds down, so that "100%" is shown only if it is true.
 * @param {number} share  From 0 to 1.
 */
export const formatPercentDown = (share) => `${Math.floor(share * 1000 + 1e-9) / 10}%`;

/** @param {number} ms */
export const formatDuration = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

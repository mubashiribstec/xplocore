/**
 * Date helpers — keep dates in the user's local timezone so storing a
 * date-only column doesn't drift by ±1 day around midnight UTC.
 */

const pad = (n: number) => n.toString().padStart(2, '0');

/** Format any Date / ISO string as a local YYYY-MM-DD. */
export const ymdLocal = (input: Date | string = new Date()): string => {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Format any Date / ISO string as a local 'YYYY-MM-DD HH:MM:SS' (MariaDB DATETIME). */
export const datetimeLocal = (input: Date | string = new Date()): string => {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '';
  return `${ymdLocal(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

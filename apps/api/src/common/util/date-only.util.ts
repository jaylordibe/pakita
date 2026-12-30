/**
 * An ISO 8601 date (a time after it is ignored) as the value a `@db.Date`
 * column stores. The date is the one written, never shifted by a time zone.
 * `null` clears the column; `undefined` leaves it alone.
 */
export function toDateOnly<Absent extends null | undefined>(
  value: string | Absent,
): Date | Absent {
  return typeof value === 'string'
    ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
    : value;
}

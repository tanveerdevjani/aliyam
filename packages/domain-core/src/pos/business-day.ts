/**
 * Computes the active restaurant "Business Day" window based on a configurable
 * rollover cutoff hour (e.g. 5 => 05:00 AM to next day 05:00 AM).
 * If current local time is 01:30 AM and cutoff is 5, the active business day
 * started yesterday at 05:00 AM and ends today at 05:00 AM.
 */
export function getBusinessDayWindow(
  now: Date = new Date(),
  cutoffHour: number = 5,
): { fromDate: string; fromTime: string; toDate: string; toTime: string } {
  const safeHour = Math.max(0, Math.min(23, Math.floor(cutoffHour)));
  const hh = String(safeHour).padStart(2, "0");
  const timeStr = `${hh}:00`;

  const start = new Date(now);
  if (start.getHours() < safeHour) {
    start.setDate(start.getDate() - 1);
  }
  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  const fmtDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  return {
    fromDate: fmtDate(start),
    fromTime: timeStr,
    toDate: fmtDate(end),
    toTime: timeStr,
  };
}

/**
 * Checks if an ISO timestamp falls within a local date+time range [from, to).
 */
export function isWithinDateTimeRange(
  isoTimestamp: string,
  fromDate: string,
  fromTime: string,
  toDate: string,
  toTime: string,
): boolean {
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return false;

  if (fromDate) {
    const startMs = Date.parse(`${fromDate}T${fromTime || "00:00"}:00`);
    if (!Number.isNaN(startMs) && ts < startMs) return false;
  }
  if (toDate) {
    const endMs = Date.parse(`${toDate}T${toTime || "23:59"}:59`);
    if (!Number.isNaN(endMs) && ts > endMs) return false;
  }
  return true;
}

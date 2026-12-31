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

/** Local "YYYY-MM-DD HH:mm" for an ISO timestamp (ISO strings themselves are UTC). */
export function formatLocalDateTime(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Date part of the daily bill number, e.g. "26122026". Uses the business day, so a bill made at
 * 1 AM continues the previous evening's series and matches that day's report.
 */
export function getBillDateCode(now: Date = new Date(), cutoffHour: number = 5): string {
  const [y, m, d] = getBusinessDayWindow(now, cutoffHour).fromDate.split("-");
  return `${d}${m}${y}`;
}

/** Daily bill number, e.g. "26122026-001". The sequence restarts at 001 every business day. */
export function formatDailyBillNumber(dateCode: string, sequence: number): string {
  return `${dateCode}-${String(sequence).padStart(3, "0")}`;
}

/**
 * Is the local time of day inside [from, to)? Times are "HH:mm" and the window may cross midnight,
 * e.g. 23:00 to 07:00.
 */
export function isTimeOfDayInWindow(isoTimestamp: string, from: string, to: string): boolean {
  const time = formatLocalDateTime(isoTimestamp).slice(11);
  if (!time || !from || !to || from === to) return false;
  return from < to ? time >= from && time < to : time >= from || time < to;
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

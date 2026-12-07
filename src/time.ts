/** Time helpers shared by the HSP and eligibility models. */

export function parseTimeToMinutes(hhmm: string): number {
  const clean = hhmm.replace(":", "").padStart(4, "0");
  const h = parseInt(clean.slice(0, 2), 10);
  const m = parseInt(clean.slice(2, 4), 10);
  return h * 60 + m;
}

/** Format an HSP `HHMM` value as `HH:MM`. */
export function formatHspTime(value?: string | null): string | undefined {
  if (!value) return undefined;
  const clean = value.replace(":", "").padStart(4, "0");
  if (!/^\d{4}$/.test(clean)) return value;
  return `${clean.slice(0, 2)}:${clean.slice(2, 4)}`;
}

/** Normalise an HSP time to compact `HHMM`. */
export function normalizeHspTime(value?: string | null): string | undefined {
  if (!value) return undefined;
  return value.replace(":", "").padStart(4, "0");
}

/** Delay in minutes between two clock times, handling the midnight rollover. */
export function computeDelayMinutes(scheduledArrival: string, actualArrival: string): number {
  const scheduled = parseTimeToMinutes(scheduledArrival);
  let actual = parseTimeToMinutes(actualArrival);
  if (actual < scheduled - 12 * 60) actual += 24 * 60;
  return Math.max(0, actual - scheduled);
}

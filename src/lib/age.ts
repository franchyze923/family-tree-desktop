// Ages from the numeric date keys the backend stores (YYYYMMDD, with 00 for an unknown
// month or day). Nothing here guesses: with no birth date there is no age.

export interface Aged { years: number; approx: boolean; atDeath: boolean }

/** Whole years from one date key to another; null when either has no year. */
export function yearsBetween(from: number, to: number): number | null {
  const fy = Math.floor(from / 10000), ty = Math.floor(to / 10000);
  if (fy <= 0 || ty <= 0) return null;
  const fm = Math.floor(from / 100) % 100, fd = from % 100;
  const tm = Math.floor(to / 100) % 100, td = to % 100;
  let years = ty - fy;
  // Only count the birthday as not yet reached when both months are known.
  if (fm && tm && (tm < fm || (tm === fm && fd && td && td < fd))) years -= 1;
  return years;
}

export function todayKey(now = new Date()): number {
  return now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
}

/**
 * A living person's age today, or a deceased person's age at death. Null when there is no
 * birth date, when a deceased person has no death date, or when the result is not credible
 * (someone marked living with a birth 115+ years ago is almost certainly not).
 */
export function ageOf(p: { birth_sort: number | null; death_sort: number | null; is_living: boolean }, now = new Date()): Aged | null {
  if (p.birth_sort == null) return null;
  const to = p.death_sort ?? (p.is_living ? todayKey(now) : null);
  if (to == null) return null;
  const years = yearsBetween(p.birth_sort, to);
  if (years == null || years < 0 || years > 125) return null;
  if (p.death_sort == null && years > 115) return null;
  const monthKnown = Math.floor(p.birth_sort / 100) % 100 > 0 && Math.floor(to / 100) % 100 > 0;
  return { years, approx: !monthKnown, atDeath: p.death_sort != null };
}

/** "Age 76", "Age about 76", "Aged 69" (at death). */
export function ageText(p: { birth_sort: number | null; death_sort: number | null; is_living: boolean }, now = new Date()): string {
  const a = ageOf(p, now);
  if (!a) return "";
  const n = a.approx ? `about ${a.years}` : `${a.years}`;
  return a.atDeath ? `Aged ${n}` : `Age ${n}`;
}

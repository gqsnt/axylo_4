const dates = new Map<string, (value: number) => string>();

/** Keep ICU formatters bounded across dashboards and remounts. */
export function dateFormatter(
  locale: string | undefined,
  timeZone: string | undefined,
  options: Intl.DateTimeFormatOptions,
): (value: number) => string {
  const key = JSON.stringify({ locale, timeZone, ...options });
  let format = dates.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { timeZone, ...options }).format;
    if (dates.size === 64) dates.delete(dates.keys().next().value!);
    dates.set(key, format);
  }
  return format;
}

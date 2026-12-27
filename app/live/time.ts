// How the live pages write times and durations, both given in milliseconds.
export function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'less than 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} min`;
  const days = Math.floor(hours / 24);
  const written = `${days} ${days === 1 ? 'day' : 'days'}`;
  return days < 7 && hours % 24 ? `${written} ${hours % 24} h` : written;
}

/** The time of the day, after its date when that is not the day of `now`. */
export function time(at: number, now = Date.now(), seconds = false): string {
  const date = new Date(at);
  const clock = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined });
  return date.toDateString() === new Date(now).toDateString() ? clock
    : `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${clock}`;
}

/** The place of a step after the previous one with a time, which need not be directly above; times need not follow the steps. */
export const apart = (ms: number): string => `${duration(Math.abs(ms))} ${ms < 0 ? 'before' : 'after'} the previous step with a time`;

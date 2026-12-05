// Keep server and browser dates identical, including near UTC midnight.
const formatter = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

export function displayDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? formatter.format(date) : "";
}
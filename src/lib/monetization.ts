/** Only exposes pricing and reservations. It does not enable a transaction. */
export function isMonetizationEnabled(envValue?: string): boolean {
  return (envValue ?? "").trim().toLowerCase() === "true";
}

/**
 * SEC filings often report names in ALL CAPS ("INTERNATIONAL BUSINESS MACHINES").
 * Multi-word all-caps names read better title-cased; short tokens (IBM, LLC, AGCO
 * as a single word) are left alone.
 */
export function displayCompanyName(name: string): string {
  const trimmed = name.trim();
  if (!/\s/.test(trimmed) || trimmed !== trimmed.toUpperCase() || !/[A-Z]/.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/(\s+)/)
    .map((word) =>
      word.length > 3 && /^[A-Z]/.test(word) ? word.charAt(0) + word.slice(1).toLowerCase() : word,
    )
    .join("");
}

/** Short corporate words that are never acronyms; other ≤4-letter tokens (IBM, AGCO) stay. */
const TITLE_CASE_SHORT_WORDS = new Set(["CORP", "INC", "CO", "BANK", "FUND", "THE", "AND", "OF"]);

/**
 * SEC filings often report names in ALL CAPS ("INTERNATIONAL BUSINESS MACHINES").
 * Multi-word all-caps names read better title-cased; short acronyms (IBM, LLC,
 * AGCO) are left alone. EDGAR's state-of-incorporation suffix
 * ("AGCO CORP /DE/") is dropped because it is filing metadata, not the name.
 */
export function displayCompanyName(name: string): string {
  const trimmed = name.trim().replace(/\s+\/[A-Z]{2}\/?$/, "");
  if (!/\s/.test(trimmed) || trimmed !== trimmed.toUpperCase() || !/[A-Z]/.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/(\s+)/)
    .map((word) =>
      /^[A-Z]/.test(word) && (word.length > 4 || TITLE_CASE_SHORT_WORDS.has(word))
        ? word.charAt(0) + word.slice(1).toLowerCase()
        : word,
    )
    .join("");
}

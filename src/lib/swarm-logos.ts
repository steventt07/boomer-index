import { FALLBACK_ICONS, REVIEWED_ICONS } from "./logo-replacements.ts";

// The browser and the offline packer agree on tile positions by local file path,
// independent of company order, scores, aliases, or the current filter.
export const TILE = 32;
export const COLUMNS = 30;
export const tileByPath = new Map(
  [...new Set([...FALLBACK_ICONS.values(), ...REVIEWED_ICONS.values()])]
    .filter((path) => path.startsWith("/"))
    .sort()
    .map((path, i) => [path, i]),
);

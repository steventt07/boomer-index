import { localCompanyIcon } from "./logos";

export type CardLogos = ReadonlyMap<string, string>;

/** Share files must be self-contained. Never forward a saved logo URL to a renderer. */
export async function readCardLogos(
  domains: readonly string[],
  read: (path: string) => Promise<Response>,
): Promise<CardLogos> {
  const logos = new Map<string, string>();
  await Promise.all(
    [...new Set(domains)].map(async (domain) => {
      const path = localCompanyIcon(domain);
      if (!path) return;
      try {
        const response = await read(path);
        if (!response.ok || response.redirected) return;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length < 8 || bytes.length > 36000) return;
        const mime =
          bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
            ? "png"
            : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
              ? "jpeg"
              : null;
        if (mime)
          logos.set(
            domain,
            "data:image/" + mime + ";base64," + btoa(String.fromCharCode(...bytes)),
          );
      } catch {
        // Missing artwork must never take down a report, preview or download.
      }
    }),
  );
  return logos;
}

export function browserCardLogos(domains: readonly string[]) {
  return readCardLogos(domains, (path) =>
    fetch(path, {
      credentials: "omit",
      mode: "same-origin",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    }),
  );
}

/** Only embed raster data, even if another caller supplies the map. */
export function cardLogoSvg(
  logos: CardLogos | undefined,
  domain: string,
  x: number,
  y: number,
  size: number,
) {
  const url = logos?.get(domain);
  if (!url || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) return "";
  const pad = Math.round(size / 10);
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size / 4)}" fill="#fff" />
    <image x="${x + pad}" y="${y + pad}" width="${size - pad * 2}" height="${size - pad * 2}" preserveAspectRatio="xMidYMid meet" href="${url}" />`;
}

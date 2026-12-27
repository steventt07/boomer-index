import { FALLBACK_ICONS, LOGO_REPLACEMENTS, REVIEWED_ICONS } from "./logo-replacements";

export type BrandLogoCandidate = {
  type?: string | null;
  url?: string | null;
  mode?: string | null;
  colors?: Array<{ hex?: string | null; name?: string | null }> | null;
  resolution?: {
    width?: number | null;
    height?: number | null;
    aspect_ratio?: number | null;
  } | null;
};

/**
 * Audited broken, blank, wrong-company, or corrupted logo URLs observed across
 * cached company lookups and brand_logos rows. Rejected at display time and
 * queued for replacement during cron logo maintenance.
 */
export const BROKEN_LOGO_URLS: ReadonlySet<string> = new Set([
  "https://media.brand.dev/f910a079-205f-4fa1-8333-0110c8f4c6ea.png", // acronis.com (AICPA SOC badge)
  "https://media.brand.dev/b26f7760-92d9-40f2-a4e6-1eb18e674100.svg", // wbd.com (Skydance 1MB SVG)
  "https://media.brand.dev/0577b71f-8f86-4173-96cb-9b4a5cde5db4.png", // equinix.com (decorative background)
  "https://media.brand.dev/59a08bde-30be-431a-9bb4-cba13efcd401.png", // corning.com (glass glare tile)
  "https://media.brand.dev/4a9fb6f6-d8b0-4880-9512-f7552ba73253.svg", // ibm.com (fill="none"-only invisible SVG)
  "https://media.brand.dev/0c212fda-b040-4019-b196-3536f1273f54.svg", // deere.com (:target sprite invisible SVG)
  "https://media.brand.dev/52625ae2-607c-434e-a83f-adfd9837e088.svg", // paccar.com (relative /img/footer.png 404)
  "https://media.brand.dev/31059e95-1258-42f1-9bbf-1576ef6b0661.svg", // textron.com (var(--primary-logo-path) invisible SVG)
  "https://media.brand.dev/dc46358a-7632-444d-b209-042d73c108b9.png", // marriott.com (flat grey rectangle)
  "https://media.brand.dev/0c3a6c72-7b89-425b-99b1-3149b9eda61d.svg", // thermofisher.com (missing style -> black box)
  "https://media.brand.dev/00afd3f0-6019-416a-8a63-e7cf135d8620.svg", // tysonfoods.com (missing style -> black oval)
  "https://media.brand.dev/313571ee-d7cd-42aa-978a-8b9b1e79c84a.png", // afginc.com (cropped red fragment)
  "https://media.brand.dev/e7d07e5a-8468-4fa6-af73-fc678ce1944e.png", // abc.xyz ("Alphabet Investor Relations" banner)
  "https://media.brand.dev/a5a6e66e-5107-4f20-8aba-f521a53c8678.svg", // perplexity.ai (cropped black arch)
  "https://media.brand.dev/6aad6971-88d8-403d-8c10-d725f307e189.png", // supabase.com (PostgreSQL elephant)
  "https://media.brand.dev/f4a9bf40-f647-4947-a02e-c92bd73b3717.svg", // mintlify.com (page screenshot)
  "https://media.brand.dev/5f3ac6a0-3aba-4662-abdb-73745c251553.svg", // tysonfoods.com (solid black square)
  "https://media.brand.dev/27194fa0-3955-431b-a7b4-3aa3f935fccc.png", // caterpillar.com (yellow triangle only)
]);

/**
 * Audited 16x16 favicons that still render while queued for higher-res replacement.
 */
export const TINY_LOGO_URLS: ReadonlySet<string> = new Set([
  "https://media.brand.dev/ff1c4c79-2157-4bf8-b9c4-becf0f974e1f.png", // aboutschwab.com (16x16)
  "https://media.brand.dev/1065243f-0b7c-48db-b745-622bf6b56538.gif", // hess.com (16x16)
  "https://media.brand.dev/d270d50c-c9c1-40c5-bcf1-08b6f00bd380.png", // ingredion.com (16x16)
  "https://media.brand.dev/9e0c8f8a-3378-46eb-8e5b-b0ab5e1c594e.png", // pfgc.com (16x16)
  "https://media.brand.dev/88640658-60de-43b6-a1b6-b5262ab0c304.png", // southwest.com (16x16)
  "https://media.brand.dev/96dc9a33-c594-4f23-ab87-8dcd6a9a3990.png", // stanleyblackanddecker.com (16x16)
  "https://media.brand.dev/a7fe46e2-ecc1-490f-b07e-390622eab190.png", // key.com (pixelated low-res key)
]);

/**
 * Audited white-on-transparent logos or light-text marks that disappear on a pure white tile.
 * UI renders these on `--logo-tile-dark` so they stay legible in both light and dark modes.
 */
export const DARK_TILE_LOGO_URLS: ReadonlySet<string> = new Set([
  "https://media.brand.dev/3c0fde6c-1a22-4e8a-a3d0-3a6dbc5231cd.svg", // loews.com
  "https://media.brand.dev/1355a307-befd-4065-8d7c-b78e8d61ade5.png", // abm.com
  "https://media.brand.dev/243c6645-5f0c-4da8-b4a4-f6a41dd21671.png", // aecom.com
  "https://media.brand.dev/d3885d37-656d-4f1f-85ab-e8a04588c0be.png", // aig.com
  "https://media.brand.dev/09f91fa4-4ef0-4a8a-bb10-b54cd8a9ad61.svg", // alaskaair.com
  "https://media.brand.dev/35155b41-e555-40fd-9ed1-0db1cbc96808.png", // alticeusa.com
  "https://media.brand.dev/c1d2efe9-7efb-4dbe-aee2-1c1bfaa914de.svg", // amd.com
  "https://media.brand.dev/f153568b-6900-4b26-a7c7-7aa5a19efaa9.svg", // amgen.com
  "https://media.brand.dev/f119dcb9-5a93-494e-a7c2-510ef2fce522.png", // amphenol.com
  "https://media.brand.dev/af665bb8-051a-4772-995a-3750e115acde.webp", // arista.com
  "https://media.brand.dev/e6b6e416-a542-4903-b818-92e1e3c0dc16.svg", // barracuda.com
  "https://media.brand.dev/32b2d3ab-a4a4-43eb-aa8c-f0e90737d77e.svg", // bestbuy.com
  "https://media.brand.dev/7cbe3388-2915-4d8d-9a64-5308d70b01a3.svg", // boeing.com
  "https://media.brand.dev/9d08e1a9-db6d-4ea0-b0fc-ba2e0777624b.svg", // boozallen.com
  "https://media.brand.dev/3f9ed609-cab6-47fb-9e48-c6f3c263cf61.png", // caesars.com
  "https://media.brand.dev/7ceb1c9d-2c6a-4e6b-8cf7-1f7fdb57eedd.png", // centene.com
  "https://media.brand.dev/aa51dc64-cf44-472c-a79e-52ab482e3685.svg", // centerpointenergy.com
  "https://media.brand.dev/081f98d9-bdc5-489a-b696-13dc8ac2b071.png", // chewy.com
  "https://media.brand.dev/2317534d-20b9-467a-991e-a09a4216d92a.webp", // concentrix.com
  "https://media.brand.dev/ccf4c870-ad85-4fbf-a6c5-0c146927d8bd.png", // csx.com
  "https://media.brand.dev/cbcbb540-613f-4b81-9cc9-de832e2cece5.svg", // delta.com
  "https://media.brand.dev/3f945084-b758-455b-8e41-c19863ab77bb.png", // devonenergy.com
  "https://media.brand.dev/9fc90ec2-a966-4252-9227-e7921d4ce7ff.svg", // dominionenergy.com
  "https://media.brand.dev/d92dd9f9-23fa-421a-a671-0f71bcf9c668.svg", // ea.com
  "https://media.brand.dev/c7eaaae9-33ed-4830-967a-37698fd98951.svg", // ecolab.com
  "https://media.brand.dev/654f605f-aee6-4714-bf89-6639ced27471.svg", // edisoninvestor.com
  "https://media.brand.dev/6b84ad6b-33ea-4489-a583-83246922794a.png", // elcompanies.com
  "https://media.brand.dev/e9962eae-fb0d-4c56-9b7a-93a103d751c3.png", // endeavorco.com
  "https://media.brand.dev/0f766cc9-c6e0-441d-b19e-5e9745e8b7af.png", // energytransfer.com
  "https://media.brand.dev/87646d13-b604-4c67-9a04-3c166dfd0b41.svg", // eversource.com
  "https://media.brand.dev/22247a8e-16c0-4c26-a7e9-667d79e05631.png", // expeditors.com
  "https://media.brand.dev/88ab2d96-d9f1-4fea-9800-c0abb6b591d7.png", // fanniemae.com
  "https://media.brand.dev/5ecb9607-1ed6-4704-a6aa-7348fd2da11a.svg", // fcx.com
  "https://media.brand.dev/0a93cef2-9ff0-401c-bc00-4cf0a59ee7d7.png", // fedex.com
  "https://media.brand.dev/35b2795f-8c8e-4ebc-bd02-a1a9928af9ad.svg", // ferguson.com
  "https://media.brand.dev/9fd0e63a-bdf6-4acb-b870-7b882eade921.png", // firstenergycorp.com
  "https://media.brand.dev/1c05967c-7905-4dfa-93fb-ab380f1c0ca0.png", // fnf.com
  "https://media.brand.dev/2029801b-133b-4edb-9205-f3e21bf7177d.png", // foxcorporation.com
  "https://media.brand.dev/0684554b-0490-49f1-949f-20727545c3a4.svg", // generalmills.com
  "https://media.brand.dev/836f8567-ad40-4709-8453-c2b21042b833.svg", // gitlab.com
  "https://media.brand.dev/9d0e283c-c7d7-4bba-a634-76e412433163.svg", // globalp.com
  "https://media.brand.dev/1d784c0b-580c-4abd-832b-7e6e29921201.svg", // grainger.com
  "https://media.brand.dev/cb296608-3687-4cfb-9fb2-965bc71d4506.svg", // graphicpkg.com
  "https://media.brand.dev/ea8640c4-4178-4049-bf63-663ef7e9f03e.png", // guardianlife.com
  "https://media.brand.dev/703edf44-7e73-4a71-905f-a9b719b8880a.svg", // henryschein.com
  "https://media.brand.dev/f3f9fa02-ff0d-427e-90c9-3c9971ac6c00.svg", // hilton.com
  "https://media.brand.dev/b43f80bf-b35d-48f4-835d-d6ba3a71e895.png", // ielp.com
  "https://media.brand.dev/fdc8858d-b1fa-49fa-9b05-90e3926a949c.svg", // iff.com
  "https://media.brand.dev/cfba4ffb-c149-494b-83c6-a08b4a31ed9b.png", // interactivebrokers.com
  "https://media.brand.dev/e0cbcecb-92db-44c2-b71a-841e6dbb4128.svg", // intuitive.com
  "https://media.brand.dev/37b93488-6f16-4fe6-b45a-fbe6f1ce0495.svg", // iqvia.com
  "https://media.brand.dev/d6912ee2-f178-4049-b1f3-a756527f5b02.svg", // jabil.com
  "https://media.brand.dev/a38d4f50-00d2-428a-9578-9a1f41addb2a.svg", // jacobs.com
  "https://media.brand.dev/53bbe85f-369d-4ffd-a835-8ea50a927d3f.svg", // jnj.com
  "https://media.brand.dev/27c24a95-3a49-4c19-bdf5-0451eb9aa86e.svg", // kenvue.com
  "https://media.brand.dev/e759b478-8365-49c2-b6b0-70167dc0177d.svg", // kkr.com
  "https://media.brand.dev/e64882eb-16df-4fea-a948-9148e3a7c937.svg", // kla.com
  "https://media.brand.dev/2302e0f3-65de-426d-b4d9-73bf33e6d87e.png", // kohls.com
  "https://media.brand.dev/f128c9f6-55ec-4222-a020-56d68d62ff94.svg", // l3harris.com
  "https://media.brand.dev/56e8cd5d-e915-4d73-9f8f-4ebdc32f187b.png", // lkqcorp.com
  "https://media.brand.dev/3c0fde6c-1a22-4e8a-a3d0-3a6dbc5231cd.svg", // loews.com
  "https://media.brand.dev/fe4e28e5-f20c-4cce-ac5d-6bfb658eb011.svg", // marshmclennan.com
  "https://media.brand.dev/d4f0256f-60d4-4b98-8af5-7fa0dffcca15.png", // mastec.com
  "https://media.brand.dev/f3ef87f3-d4b9-47b3-9fd8-b9a4311ae59a.svg", // micron.com
  "https://media.brand.dev/049de531-7d11-402e-b832-b81947212dbc.svg", // morganstanley.com
  "https://media.brand.dev/a9ee84f6-d481-403c-907b-6867eac68f99.svg", // mtb.com
  "https://media.brand.dev/a51e3352-8b2a-4440-98aa-5dc125437502.png", // murphyusa.com
  "https://media.brand.dev/1ad15237-2bfc-4e09-b414-26a50d7fe4a7.svg", // n-able.com
  "https://media.brand.dev/909792b7-96bf-47c8-8bcf-a7b525aced32.svg", // norfolksouthern.com
  "https://media.brand.dev/e00db529-e48e-445d-a006-8da714a226a3.svg", // northropgrumman.com
  "https://media.brand.dev/839e7cb8-0576-4b4d-9a2d-c6de0ce65689.png", // nucor.com
  "https://media.brand.dev/1a964095-ab07-4930-979f-189a58b5ad8c.png", // nvrinc.com
  "https://media.brand.dev/c32688d5-f72d-4c30-a0af-40b8422c371b.png", // oneok.com
  "https://media.brand.dev/8b183b41-cedc-41c5-828e-7207b08e4993.png", // otis.com
  "https://media.brand.dev/cc2ce26b-0d7c-418a-b1f4-ee6152fb9c06.png", // ovintiv.com
  "https://media.brand.dev/e6a685cb-ebde-4e53-a035-265ff36cf272.webp", // owens-minor.com
  "https://media.brand.dev/49529bff-1594-4890-8831-89100ace231d.svg", // paramount.com
  "https://media.brand.dev/507e5e02-2318-4c6c-b659-59ceb1a7b2a3.webp", // quantaservices.com
  "https://media.brand.dev/12ad9b63-8732-4470-b8e9-3fbe131b8782.png", // questdiagnostics.com
  "https://media.brand.dev/7734d8f9-2d5f-4472-816e-6eb1b0678c0a.svg", // reliance.com
  "https://media.brand.dev/4b6aa8a2-c37d-4b7e-9c5c-81a8dcf01f45.svg", // republicservices.com
  "https://media.brand.dev/194f0064-d391-4441-a2f8-48100a96d739.svg", // rtx.com
  "https://media.brand.dev/109505f0-6109-4935-901f-dcf70583658c.svg", // saic.com
  "https://media.brand.dev/2aeb1056-493f-4425-ae34-d5a65ccf6e87.png", // sysco.com
  "https://media.brand.dev/6543ad2d-acad-4705-95de-b1c0f930686d.svg", // taylormorrison.com
  "https://media.brand.dev/67960f59-01c6-4be9-815c-eee4b637b28f.svg", // thehersheycompany.com
  "https://media.brand.dev/7ee6375f-b573-4f5e-8251-47d3bf9f1fe4.svg", // thrivent.com
  "https://media.brand.dev/cd044856-a258-4881-ab22-e42603634185.svg", // unitedrentals.com
  "https://media.brand.dev/3e4036fe-9427-48f1-a456-47a41b76ca2e.svg", // valero.com
  "https://media.brand.dev/44940a63-8f0d-4a3f-bf5e-35d51462be9c.svg", // vfc.com
  "https://media.brand.dev/38b01d4f-a81d-429c-a77e-05865fd1ec43.svg", // visa.com
  "https://media.brand.dev/9b517388-d23a-48c6-8530-a8d54a31ecea.png", // wellsfargo.com
  "https://media.brand.dev/bb7c476d-5ab3-4228-b8df-093c7da89ef8.svg", // wm.com
  "https://media.brand.dev/8f1eaa27-63d6-481c-9e47-e8f39f98ac00.svg", // xcelenergy.com
  "https://media.brand.dev/150442f6-4d7b-49ec-b818-bf5df069667d.svg", // xylem.com
  "https://media.brand.dev/4964ebc9-b27e-4fce-ac30-6772c0d025a5.svg", // exxonmobil.com (light grey wordmark)
  "https://media.brand.dev/bd253872-b114-4e74-a1ae-4686b5b34bf1.svg", // pornhub.com (white "Porn")
  "https://media.brand.dev/c1de60c7-95b2-433d-be71-2e9a91c9beb3.png", // soundchecklive.io
  "https://media.brand.dev/94e57502-451d-4bcd-a742-172dea07d581.svg", // synmax.com
]);

const PARKED_OR_HOSTING_DOMAINS = new Set([
  "godaddy.com",
  "sedo.com",
  "hugedomains.com",
  "dan.com",
  "afternic.com",
  "namecheap.com",
]);

/** The URL to render for a stored logo: its audited square-icon replacement, if any. */
export function displayLogoUrl<T extends string | null | undefined>(url: T): T | string {
  return (url && LOGO_REPLACEMENTS.get(url)) || url;
}

/** An exact reviewed, same-origin file for offline fallbacks and export canvases. */
export function localCompanyIcon(domain?: string | null): string | null {
  const key = domain?.trim().toLowerCase();
  if (!key) return null;
  const preferred = REVIEWED_ICONS.get(key);
  return preferred?.startsWith("/") ? preferred : (FALLBACK_ICONS.get(key) ?? null);
}

/** Display only. Preserve the saved brand and score data for all other readers. */
export function companyLogoUrl(stored: string | null | undefined, domain?: string | null) {
  const key = domain?.trim().toLowerCase();
  const icon = key && REVIEWED_ICONS.get(key);
  const url = icon || displayLogoUrl(stored);
  return url && !isBrokenLogoUrl(url) ? url : localCompanyIcon(key);
}

export function isBrokenLogoUrl(url: string | null | undefined): boolean {
  return Boolean(url && BROKEN_LOGO_URLS.has(url));
}

export function isTinyLogoUrl(url: string | null | undefined): boolean {
  return Boolean(url && TINY_LOGO_URLS.has(url));
}

export function isLogoNeedingRepair(url: string | null | undefined): boolean {
  return isBrokenLogoUrl(url) || isTinyLogoUrl(url);
}

export function needsDarkLogoTile(url: string | null | undefined): boolean {
  return Boolean(url && DARK_TILE_LOGO_URLS.has(url));
}

export function resolveDisplayLogo(
  lookupLogo: string | null | undefined,
  brandLogo: string | null | undefined,
): string | null {
  if (lookupLogo && !isBrokenLogoUrl(lookupLogo)) return lookupLogo;
  if (brandLogo && !isBrokenLogoUrl(brandLogo)) return brandLogo;
  return null;
}

export function isUsableBrandDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const normalized = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  return Boolean(normalized && !PARKED_OR_HOSTING_DOMAINS.has(normalized));
}

function hexLuminance(hex: string): number | null {
  const cleaned = hex.trim().replace(/^#/, "");
  let r: number;
  let g: number;
  let b: number;
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    r = parseInt(cleaned[0]! + cleaned[0]!, 16);
    g = parseInt(cleaned[1]! + cleaned[1]!, 16);
    b = parseInt(cleaned[2]! + cleaned[2]!, 16);
  } else if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    r = parseInt(cleaned.slice(0, 2), 16);
    g = parseInt(cleaned.slice(2, 4), 16);
    b = parseInt(cleaned.slice(4, 6), 16);
  } else {
    return null;
  }
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function isLightOnlyColors(
  colors: ReadonlyArray<{ hex?: string | null; name?: string | null }> | null | undefined,
): boolean {
  if (!colors || colors.length === 0) return false;
  const luminances = colors
    .map((c) => (c.hex ? hexLuminance(c.hex) : null))
    .filter((v): v is number => v !== null);
  return luminances.length > 0 && luminances.every((lum) => lum >= 0.85);
}

function candidateAspectRatio(candidate: BrandLogoCandidate): number | null {
  const raw = candidate.resolution?.aspect_ratio;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  const w = candidate.resolution?.width;
  const h = candidate.resolution?.height;
  if (
    typeof w === "number" &&
    typeof h === "number" &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0
  ) {
    return w / h;
  }
  return null;
}

function scoreLogoCandidate(candidate: BrandLogoCandidate): number {
  let score = 0;
  if (candidate.mode === "light") score += 60;
  else if (candidate.mode === "has_opaque_background") score += 55;
  else if (candidate.mode === "dark") score -= 60;

  if (isLightOnlyColors(candidate.colors)) score -= 90;

  if (candidate.type === "icon") score += 25;
  else if (candidate.type === "logo") score += 10;

  // Logos render in square tiles, so a square icon must outrank a light-mode
  // wordmark even when the icon carries no mode hint.
  const ratio = candidateAspectRatio(candidate);
  if (ratio !== null) {
    if (ratio >= 0.65 && ratio <= 1.8) score += 40;
    else if (ratio > 8 || ratio < 0.125) score -= 45;
    else if (ratio > 4.5 || ratio < 0.22) score -= 25;
    else if (ratio >= 2.5) score -= 10;
  }

  const w = candidate.resolution?.width;
  const h = candidate.resolution?.height;
  const dims = [w, h].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0,
  );
  if (dims.length > 0) {
    const minDim = Math.min(...dims);
    if (minDim < 32) score -= 85;
    else if (minDim < 48) score -= 25;
    else if (minDim >= 64) score += 15;
  }

  if (candidate.url && TINY_LOGO_URLS.has(candidate.url)) score -= 200;
  return score;
}

export function rankBrandLogos(
  logos: readonly BrandLogoCandidate[] | null | undefined,
  excludeUrls?: ReadonlySet<string>,
): BrandLogoCandidate[] {
  if (!logos || logos.length === 0) return [];
  const valid = logos
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ candidate }) => {
      const url = candidate.url;
      if (typeof url !== "string" || !url.startsWith("https://")) return false;
      if (candidate.type !== "icon" && candidate.type !== "logo") return false;
      if (BROKEN_LOGO_URLS.has(url)) return false;
      if (excludeUrls?.has(url)) return false;
      return true;
    });

  return valid
    .map((entry) => ({ ...entry, score: scoreLogoCandidate(entry.candidate) }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index))
    .map((entry) => entry.candidate);
}

function isWhitePaint(token: string): boolean {
  const c = token.trim().toLowerCase();
  return (
    c === "#fff" ||
    c === "#ffffff" ||
    c === "white" ||
    c === "#fefefe" ||
    c === "#fafafa" ||
    c === "#f8f8f8" ||
    /^rgb\(\s*25[0-5]\s*,\s*25[0-5]\s*,\s*25[0-5]\s*\)$/.test(c)
  );
}

export function inspectLogoSvg(svgText: string): {
  ok: boolean;
  reason?: string;
  whiteOnly?: boolean;
} {
  if (/var\(--/i.test(svgText)) return { ok: false, reason: "css-var" };
  if (/:target\b/i.test(svgText)) return { ok: false, reason: "css-target-sprite" };
  if (/(?:xlink:)?href\s*=\s*["']\/(?!\/)/i.test(svgText)) {
    return { ok: false, reason: "relative-href" };
  }
  if (svgText.length > 250_000 && /<image\b/i.test(svgText)) {
    return { ok: false, reason: "oversized-embedded-svg" };
  }

  const hasClassAttr = /\bclass\s*=\s*["'][^"']+["']/.test(svgText);
  const hasStyleTag = /<style\b/i.test(svgText);
  const paintTokens = [
    ...svgText.matchAll(
      /(?:fill|stroke)\s*[:=]\s*["']?\s*(#[0-9a-fA-F]{3,8}|[a-zA-Z]+|rgb\([^)]+\))/gi,
    ),
  ]
    .map((m) => m[1]!.toLowerCase())
    .filter((token) => token !== "none" && token !== "transparent" && token !== "url");

  if (hasClassAttr && !hasStyleTag && paintTokens.length === 0) {
    return { ok: false, reason: "missing-style-classes" };
  }
  if (
    /\bfill\s*=\s*["']none["']/i.test(svgText) &&
    paintTokens.length === 0 &&
    !hasStyleTag &&
    !/<image\b/i.test(svgText)
  ) {
    return { ok: false, reason: "fill-none-only" };
  }

  if (paintTokens.length > 0 && paintTokens.every(isWhitePaint)) {
    return { ok: true, whiteOnly: true };
  }

  return { ok: true };
}

/**
 * True when a wordmark is so wide that it becomes illegible inside a square
 * tile (Google DeepMind, Anthropic, UnitedHealth). Moderately wide marks such as
 * Stripe or Google stay recognisable and keep rendering.
 */
export function isWordmarkAspect(width: number, height: number, widest = 3.5): boolean {
  return width > 0 && height > 0 && width / height >= widest;
}

/** A circle leaves less room than a square tile, so wordmarks give way to initials sooner. */
export const CIRCLE_WIDEST = 2.7;

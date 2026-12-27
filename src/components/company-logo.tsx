import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { unpackLogo, type ScoredCompanyWire } from "@/lib/scored-companies";
import {
  companyLogoUrl,
  isWordmarkAspect,
  localCompanyIcon,
  needsDarkLogoTile,
  resolveDisplayLogo,
} from "@/lib/logos";
import { sanitizeText } from "@/lib/safe-text";

const SIZE_CLASSES = {
  xs: "size-5",
  sm: "size-8",
  md: "size-9",
  lg: "size-12",
  xl: "size-12 sm:size-14",
} as const;

const IMAGE_PADDING = {
  xs: "p-px",
  sm: "p-0.5",
  md: "p-0.5",
  lg: "p-1.5",
  xl: "p-1",
} as const;

const Directory = createContext<ReadonlyMap<string, string> | null>(null);

/** Supplement domain-only rows (including the graph and stack audit) from data already on the page. */
export function CompanyLogoDirectory({
  wire,
  candidates,
  children,
}: {
  wire: readonly ScoredCompanyWire[];
  candidates: readonly { domain: string; logo: string | null }[];
  children: ReactNode;
}) {
  const logos = useMemo(() => {
    const map = new Map<string, string>();
    for (const { domain, logo } of candidates) {
      if (logo) map.set(domain, logo);
    }
    for (const [domain, , stored] of wire) {
      const logo = resolveDisplayLogo(unpackLogo(stored), map.get(domain));
      if (logo) map.set(domain, logo);
    }
    return map;
  }, [wire, candidates]);
  return <Directory.Provider value={logos}>{children}</Directory.Provider>;
}

export function CompanyLogo({
  src: storedSrc,
  domain,
  name = "",
  size = "md",
  shape = "rounded",
  eager = false,
  widest,
}: {
  src?: string | null | undefined;
  domain?: string | null | undefined;
  name?: string;
  size?: keyof typeof SIZE_CLASSES;
  shape?: "rounded" | "circle";
  eager?: boolean;
  /** Width to height ratio past which a wordmark gives way to the initial. */
  widest?: number | undefined;
}) {
  const directory = useContext(Directory);
  const cached = domain ? directory?.get(domain) : undefined;
  const primary = companyLogoUrl(resolveDisplayLogo(storedSrc, cached), domain);
  const [rejected, setRejected] = useState<readonly string[]>([]);
  const src = primary && rejected.includes(primary) ? localCompanyIcon(domain) : primary;
  const shapeClass =
    shape === "circle"
      ? "rounded-full"
      : size === "xs"
        ? "rounded"
        : size === "sm"
          ? "rounded-md"
          : "rounded-lg";
  const sizeClass = SIZE_CLASSES[size];

  if (src && !rejected.includes(src)) {
    const reject = () => setRejected((prev) => (prev.includes(src) ? prev : [...prev, src]));
    const check = (image: HTMLImageElement) => {
      const { naturalWidth, naturalHeight } = image;
      if (!naturalWidth || !naturalHeight || isWordmarkAspect(naturalWidth, naturalHeight, widest))
        reject();
    };
    const tileClass = needsDarkLogoTile(src) ? "bg-logo-tile-dark" : "bg-logo-tile";
    return (
      <img
        key={src}
        src={src}
        alt=""
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        ref={(image) => {
          // Server-rendered images may finish before React attaches the event listeners.
          if (image?.complete) check(image);
        }}
        onError={reject}
        onLoad={(event) => check(event.currentTarget)}
        className={`${sizeClass} shrink-0 ${shapeClass} ${tileClass} object-contain ${IMAGE_PADDING[size]}`}
      />
    );
  }

  const initial = Array.from(sanitizeText(name, 80).trim())[0]?.toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      className={`flex ${sizeClass} shrink-0 items-center justify-center ${shapeClass} bg-muted font-display ${size === "xs" ? "text-[10px]" : "text-sm"} font-bold text-muted-foreground`}
    >
      {initial}
    </span>
  );
}

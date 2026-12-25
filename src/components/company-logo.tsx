import { useState } from "react";
import { displayLogoUrl, isBrokenLogoUrl, isWordmarkAspect, needsDarkLogoTile } from "@/lib/logos";
import { sanitizeText } from "@/lib/safe-text";

const SIZE_CLASSES = {
  sm: "size-8",
  md: "size-9",
  lg: "size-12",
  xl: "size-12 sm:size-14",
} as const;

const IMAGE_PADDING = {
  sm: "p-0.5",
  md: "p-0.5",
  lg: "p-1.5",
  xl: "p-1",
} as const;

export function CompanyLogo({
  src: storedSrc,
  name = "",
  size = "md",
  shape = "rounded",
  eager = false,
  widest,
}: {
  src: string | null | undefined;
  name?: string;
  size?: "sm" | "md" | "lg" | "xl";
  shape?: "rounded" | "circle";
  eager?: boolean;
  /** Width to height ratio past which a wordmark gives way to the initial. */
  widest?: number | undefined;
}) {
  const src = displayLogoUrl(storedSrc);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  // Very wide wordmarks shrink to illegible slivers inside a square tile; show
  // the monogram instead so every row stays scannable.
  const [wideSrc, setWideSrc] = useState<string | null>(null);
  const shapeClass =
    shape === "circle" ? "rounded-full" : size === "sm" ? "rounded-md" : "rounded-lg";
  const sizeClass = SIZE_CLASSES[size];

  if (src && !isBrokenLogoUrl(src) && failedSrc !== src && wideSrc !== src) {
    const tileClass = needsDarkLogoTile(src) ? "bg-logo-tile-dark" : "bg-logo-tile";
    return (
      <img
        src={src}
        alt=""
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(src)}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (isWordmarkAspect(naturalWidth, naturalHeight, widest)) setWideSrc(src);
        }}
        className={`${sizeClass} shrink-0 ${shapeClass} ${tileClass} object-contain ${IMAGE_PADDING[size]}`}
      />
    );
  }

  const initial = sanitizeText(name, 80).slice(0, 1).toUpperCase();
  const fallbackShape =
    shape === "circle" ? "rounded-full" : size === "xl" ? "rounded-lg" : "rounded-md";
  return (
    <span
      aria-hidden="true"
      className={`flex ${sizeClass} shrink-0 items-center justify-center ${fallbackShape} bg-muted font-display text-sm font-bold text-muted-foreground`}
    >
      {initial}
    </span>
  );
}

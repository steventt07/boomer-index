import type { CookedLevel } from "@/lib/levels";
import { cn } from "@/lib/utils";

export type LevelArtworkSize = "3xs" | "2xs" | "xs" | "sm" | "md" | "lg";

const SIZE_CLASSES: Record<LevelArtworkSize, string> = {
  "3xs": "size-4",
  "2xs": "size-6",
  xs: "size-9",
  sm: "size-12 sm:size-14",
  md: "size-18 sm:size-20",
  lg: "size-28 sm:size-32",
};

const SIZE_PX: Record<LevelArtworkSize, number> = {
  "3xs": 16,
  "2xs": 24,
  xs: 36,
  sm: 56,
  md: 80,
  lg: 128,
};

/**
 * Tactile 3D studio icon pairing light and dark transparent plates
 * for a company's Boomer Index level.
 */
export function LevelArtwork({
  level,
  size = "sm",
  eager = false,
  decorative = true,
  className,
}: {
  level: CookedLevel;
  size?: LevelArtworkSize | undefined;
  eager?: boolean | undefined;
  decorative?: boolean | undefined;
  className?: string | undefined;
}) {
  const px = SIZE_PX[size];
  const sizeClass = SIZE_CLASSES[size];
  const small = px <= 24;
  const light = (small && level.artworkSmallLight) || level.artworkLight;
  const dark = (small && level.artworkSmallDark) || level.artworkDark;
  const loading = eager ? "eager" : "lazy";
  const alt = decorative ? "" : level.artworkAlt;

  return (
    <span
      data-level-artwork={level.id}
      aria-hidden={decorative ? true : undefined}
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
    >
      <img
        src={light}
        alt={alt}
        width={px}
        height={px}
        loading={loading}
        decoding="async"
        className={cn(
          sizeClass,
          "object-contain select-none drop-shadow-[0_4px_10px_oklch(0.15_0.015_260/0.12)] dark:hidden",
        )}
      />
      <img
        src={dark}
        alt={alt}
        width={px}
        height={px}
        loading={loading}
        decoding="async"
        className={cn(
          "hidden object-contain select-none drop-shadow-[0_6px_14px_oklch(0_0_0/0.45)] dark:block",
          sizeClass,
        )}
      />
    </span>
  );
}

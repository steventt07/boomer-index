import type { CookedLevel } from "@/lib/levels";
import { cn } from "@/lib/utils";

export type LevelArtworkSize = "xs" | "sm" | "md" | "lg";

const SIZE_CLASSES: Record<LevelArtworkSize, string> = {
  xs: "size-8",
  sm: "size-10 sm:size-12",
  md: "size-16 sm:size-20",
  lg: "size-24 sm:size-28",
};

const SIZE_PX: Record<LevelArtworkSize, number> = {
  xs: 32,
  sm: 48,
  md: 80,
  lg: 112,
};

/**
 * Editorial copperplate spot illustration pairing light and dark newsprint
 * plates for a company's Boomer Index cooked level.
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
  const loading = eager ? "eager" : "lazy";
  const alt = decorative ? "" : level.artworkAlt;

  return (
    <span
      data-level-artwork={level.id}
      aria-hidden={decorative ? true : undefined}
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
    >
      <img
        src={level.artworkLight}
        alt={alt}
        width={px}
        height={px}
        loading={loading}
        decoding="async"
        className={cn(sizeClass, "object-contain mix-blend-multiply select-none dark:hidden")}
      />
      <img
        src={level.artworkDark}
        alt={alt}
        width={px}
        height={px}
        loading={loading}
        decoding="async"
        className={cn("hidden object-contain mix-blend-lighten select-none dark:block", sizeClass)}
      />
    </span>
  );
}

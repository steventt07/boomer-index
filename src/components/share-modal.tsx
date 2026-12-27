import { CompanyLogo } from "@/components/company-logo";
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  ImageDown,
  Link2,
  Moon,
  Share2,
  Sun,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { browserCardLogos, type CardLogos } from "@/lib/card-logos";
import { companyPagePath } from "@/lib/company-seo";
import type { BoomerResult } from "@/lib/scoring";
import { sanitizeText } from "@/lib/safe-text";
import {
  buildMarkdownSummary,
  buildScoreBadgeSvg,
  buildScoreCardSvg,
  buildSharePostText,
  buildXShareIntentUrl,
  type CardArt,
} from "@/lib/share-card";

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type CopyAction = "md" | "badge" | "readme" | "cardurl" | "xpost" | "link";

export function ShareModal({
  result,
  open,
  onOpenChange,
}: {
  result: BoomerResult;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [cardTheme, setCardTheme] = useState<"light" | "dark">("light");
  const [copiedType, setCopiedType] = useState<CopyAction | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [renderingPng, setRenderingPng] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [art, setArt] = useState<Record<"light" | "dark", CardArt>>();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  // The pictures are large, so load them only when somebody opens the dialog.
  useEffect(() => {
    if (!open || art) return;
    let active = true;
    import("@/lib/level-art-data")
      .then((mod) => active && setArt(mod.LEVEL_ART))
      .catch(() => {
        /* the card still works without its picture */
      });
    return () => {
      active = false;
    };
  }, [open, art]);

  const { domain: companyDomain } = result.company;
  const [brand, setBrand] = useState<{ domain: string; logos: CardLogos }>();
  const logos = brand?.domain === companyDomain ? brand.logos : undefined;
  useEffect(() => {
    if (!open || logos) return;
    let active = true;
    void browserCardLogos([companyDomain]).then((data) => {
      if (active) setBrand({ domain: companyDomain, logos: data });
    });
    return () => {
      active = false;
    };
  }, [open, companyDomain, logos]);

  const cardSvg = useMemo(
    () => buildScoreCardSvg(result, { theme: cardTheme, art: art?.[cardTheme], logos }),
    [result, cardTheme, art, logos],
  );
  const previewSrc = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`,
    [cardSvg],
  );
  const xIntentUrl = useMemo(() => buildXShareIntentUrl(result), [result]);
  const pagePath = companyPagePath(result.company.domain);
  const safeSlug = result.company.domain.replace(/[^a-z0-9.-]+/gi, "-");

  const copyText = async (type: CopyAction) => {
    const origin = window.location.origin.replace(/\/+$/, "");
    const domain = encodeURIComponent(result.company.domain);
    const ogPngUrl = `${origin}/api/public/og/${domain}.png${cardTheme === "dark" ? "?theme=dark" : ""}`;
    const pageUrl = `${origin}${pagePath}`;
    const content =
      type === "md"
        ? buildMarkdownSummary(result, origin)
        : type === "badge"
          ? buildScoreBadgeSvg(result, logos)
          : type === "cardurl"
            ? ogPngUrl
            : type === "xpost"
              ? buildSharePostText(result)
              : type === "link"
                ? pageUrl
                : `[![Boomer Index](${origin}/api/public/badge?domain=${domain})](${pageUrl})`;
    try {
      await navigator.clipboard?.writeText(content);
      setCopiedType(type);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedType(null), 2000);
    } catch {
      setExportError("Clipboard access isn't available here.");
    }
  };

  const downloadSvg = () => {
    setExportError(null);
    triggerDownload(
      new Blob([cardSvg], { type: "image/svg+xml;charset=utf-8" }),
      `boomer-index-${safeSlug}.svg`,
    );
  };

  const downloadPng = () => {
    setExportError(null);
    setRenderingPng(true);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 1200;
        canvas.height = 630;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setExportError("Canvas export isn't available in this browser.");
          setRenderingPng(false);
          return;
        }
        ctx.drawImage(img, 0, 0, 1200, 630);
        canvas.toBlob((blob) => {
          setRenderingPng(false);
          if (!blob) {
            setExportError("Could not encode PNG image. Try Download SVG instead.");
            return;
          }
          triggerDownload(blob, `boomer-index-${safeSlug}.png`);
        }, "image/png");
      } catch {
        setRenderingPng(false);
        setExportError("Could not render PNG image. Try Download SVG instead.");
      }
    };
    img.onerror = () => {
      setRenderingPng(false);
      setExportError("Could not render PNG preview. Try Download SVG instead.");
    };
    img.src = previewSrc;
  };

  const nativeShare = async () => {
    setExportError(null);
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") return;
    const url = `${window.location.origin}${pagePath}`;
    const text = buildSharePostText(result);
    try {
      await navigator.share({
        title: `${result.company.name} on the Boomer Index`,
        text,
        url,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setExportError("Device share sheet isn't available here.");
    }
  };

  const safeCompanyName =
    sanitizeText(result.company.name, 120) || sanitizeText(result.company.domain, 253);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl bg-card text-foreground [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8 font-display text-xl font-bold">
            <CompanyLogo
              src={result.company.logo}
              domain={result.company.domain}
              name={safeCompanyName}
              size="sm"
            />
            <span className="min-w-0 break-words">Share {safeCompanyName} scorecard</span>
          </DialogTitle>
          <DialogDescription>
            Share the canonical page link, post to X with a 1200×630 PNG preview, or export SVG,
            Markdown, or a README badge.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
          <span className="min-w-0 break-all font-mono text-muted-foreground">
            Preview (1200×630) · boomerindex.com{pagePath}
          </span>
          <div className="inline-flex gap-1 rounded-lg border border-border bg-background p-0.5">
            {(
              [
                { id: "light", label: "Light card", Icon: Sun },
                { id: "dark", label: "Dark card", Icon: Moon },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={cardTheme === id}
                onClick={() => setCardTheme(id)}
                className={`inline-flex min-h-9 items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  cardTheme === id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-border bg-muted/40">
          <img
            src={previewSrc}
            alt={`${safeCompanyName} Boomer Index score card preview`}
            className="aspect-[1200/630] w-full object-contain"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          {canNativeShare && (
            <button
              type="button"
              onClick={() => void nativeShare()}
              className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-ember"
            >
              <Share2 className="size-3.5" aria-hidden="true" />
              Share via device
            </button>
          )}
          <a
            href={xIntentUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              canNativeShare
                ? "border border-border bg-background text-foreground hover:bg-muted"
                : "bg-primary text-primary-foreground hover:bg-ember"
            }`}
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            Post on X
          </a>
          <button
            type="button"
            onClick={() => void copyText("link")}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "link" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Link2 className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "link" ? "Copied page link" : "Copy page link"}
          </button>
          <button
            type="button"
            onClick={() => void copyText("xpost")}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "xpost" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "xpost" ? "Copied X post" : "Copy X post"}
          </button>
          <button
            type="button"
            disabled={renderingPng || !logos}
            onClick={downloadPng}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
          >
            <ImageDown className="size-3.5" aria-hidden="true" />
            {renderingPng ? "Rendering PNG…" : "Download PNG"}
          </button>
          <button
            type="button"
            disabled={!logos}
            onClick={downloadSvg}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Download SVG
          </button>
          <button
            type="button"
            onClick={() => void copyText("cardurl")}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "cardurl" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "cardurl" ? "Copied PNG card URL" : "Copy PNG card URL"}
          </button>
          <button
            type="button"
            onClick={() => void copyText("md")}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "md" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "md" ? "Copied Markdown" : "Copy Markdown"}
          </button>
          <button
            type="button"
            disabled={!logos}
            onClick={() => void copyText("badge")}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "badge" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Code2 className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "badge" ? "Copied SVG badge" : "Copy SVG badge"}
          </button>
          <button
            type="button"
            onClick={() => void copyText("readme")}
            className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "readme" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Code2 className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "readme" ? "Copied live README badge" : "Copy live README badge"}
          </button>
        </div>

        {exportError && (
          <p role="alert" className="text-xs text-cooked">
            {exportError}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

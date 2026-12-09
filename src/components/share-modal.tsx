import { Check, Code2, Copy, Download, ImageDown, Moon, Share2, Sun } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { BoomerResult } from "@/lib/scoring";
import { buildMarkdownSummary, buildScoreBadgeSvg, buildScoreCardSvg } from "@/lib/share-card";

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
  const [copiedType, setCopiedType] = useState<"md" | "badge" | "readme" | "cardurl" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [renderingPng, setRenderingPng] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const cardSvg = useMemo(
    () => buildScoreCardSvg(result, { theme: cardTheme }),
    [result, cardTheme],
  );
  const previewSrc = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`,
    [cardSvg],
  );

  const safeSlug = result.company.domain.replace(/[^a-z0-9.-]+/gi, "-");

  const copyText = async (type: "md" | "badge" | "readme" | "cardurl") => {
    const origin = window.location.origin.replace(/\/+$/, "");
    const domain = encodeURIComponent(result.company.domain);
    const content =
      type === "md"
        ? buildMarkdownSummary(result, origin)
        : type === "badge"
          ? buildScoreBadgeSvg(result)
          : type === "cardurl"
            ? `${origin}/api/public/card?domain=${domain}&theme=${cardTheme}`
            : `[![Boomer Index](${origin}/api/public/badge?domain=${domain})](${origin}/?company=${domain})`;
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
    const url = `${window.location.origin}/?company=${encodeURIComponent(result.company.domain)}`;
    const text =
      result.score !== null && !result.incomplete
        ? `${result.company.name} scored ${result.score}/100 on Boomer Index.`
        : `${result.company.name} on Boomer Index`;
    try {
      await navigator.share({
        title: `${result.company.name} — Boomer Index`,
        text,
        url,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setExportError("Device share sheet isn't available here.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl bg-card text-foreground">
        <DialogHeader>
          <DialogTitle className="font-display text-xl font-bold">
            Share {result.company.name} scorecard
          </DialogTitle>
          <DialogDescription>
            Export a 1200×630 scorecard PNG/SVG or copy a sourced Markdown summary or README badge.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-mono text-muted-foreground">Preview (1200×630)</span>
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
            alt={`${result.company.name} Boomer Index score card preview`}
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
          <button
            type="button"
            disabled={renderingPng}
            onClick={downloadPng}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
              canNativeShare
                ? "border border-border bg-background text-foreground hover:bg-muted"
                : "bg-primary text-primary-foreground hover:bg-ember"
            }`}
          >
            <ImageDown className="size-3.5" aria-hidden="true" />
            {renderingPng ? "Rendering PNG…" : "Download PNG"}
          </button>
          <button
            type="button"
            onClick={downloadSvg}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Download SVG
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
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {copiedType === "readme" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Code2 className="size-3.5" aria-hidden="true" />
            )}
            {copiedType === "readme" ? "Copied live README badge" : "Copy live README badge"}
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
            {copiedType === "cardurl" ? "Copied live card URL" : "Copy live card URL"}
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

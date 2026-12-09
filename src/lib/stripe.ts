import {
  CREDIT_TOPUP_PACKS,
  quoteMonitoringPlan,
  type CreditTopupPackId,
  type ScanCadence,
} from "./deep-scan";

export type StripeCheckoutInput =
  | {
      kind: "subscription";
      userId: string;
      customerEmail?: string | undefined;
      companyCount: number;
      cadence: ScanCadence;
      priceId?: string | undefined;
      successUrl: string;
      cancelUrl: string;
    }
  | {
      kind: "topup";
      userId: string;
      customerEmail?: string | undefined;
      packId: CreditTopupPackId;
      priceId?: string | undefined;
      successUrl: string;
      cancelUrl: string;
    };

function assertSafeRedirectUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Redirect URL must use http or https.");
  }
  return parsed.toString();
}

export function buildStripeCheckoutParams(input: StripeCheckoutInput): URLSearchParams {
  if (!input.userId.trim()) throw new Error("Missing userId for Stripe Checkout.");
  const successUrl = assertSafeRedirectUrl(input.successUrl);
  const cancelUrl = assertSafeRedirectUrl(input.cancelUrl);

  const params = new URLSearchParams();
  params.set("success_url", successUrl);
  params.set("cancel_url", cancelUrl);
  params.set("client_reference_id", input.userId.trim());
  params.set("allow_promotion_codes", "true");
  if (input.customerEmail?.trim()) {
    params.set("customer_email", input.customerEmail.trim());
  }

  if (input.kind === "topup") {
    const pack = CREDIT_TOPUP_PACKS.find((p) => p.id === input.packId);
    if (!pack) throw new Error(`Unknown credit pack: ${input.packId}`);
    params.set("mode", "payment");
    params.set("line_items[0][quantity]", "1");
    if (input.priceId?.trim()) {
      params.set("line_items[0][price]", input.priceId.trim());
    } else {
      params.set("line_items[0][price_data][currency]", "usd");
      params.set("line_items[0][price_data][unit_amount]", String(pack.priceUsd * 100));
      params.set(
        "line_items[0][price_data][product_data][name]",
        `Boomer Index Work Credits — ${pack.name} (${pack.credits} credits)`,
      );
      params.set("line_items[0][price_data][product_data][description]", pack.description);
    }
    params.set("metadata[kind]", "topup");
    params.set("metadata[user_id]", input.userId.trim());
    params.set("metadata[pack_id]", pack.id);
    params.set("metadata[credits]", String(pack.credits));
    return params;
  }

  const quote = quoteMonitoringPlan({
    companyCount: input.companyCount,
    cadence: input.cadence,
  });
  params.set("mode", "subscription");
  params.set("line_items[0][quantity]", "1");
  if (input.priceId?.trim()) {
    params.set("line_items[0][price]", input.priceId.trim());
  } else {
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", String(quote.monthlyPriceUsd * 100));
    params.set("line_items[0][price_data][recurring][interval]", "month");
    params.set(
      "line_items[0][price_data][product_data][name]",
      `Boomer Index Monitoring (${quote.label})`,
    );
    params.set(
      "line_items[0][price_data][product_data][description]",
      `Continuous monitoring for ${quote.companyCount} companies + ${quote.monthlyCredits} monthly Work Credits.`,
    );
  }
  params.set("metadata[kind]", "subscription");
  params.set("metadata[user_id]", input.userId.trim());
  params.set("metadata[company_count]", String(quote.companyCount));
  params.set("metadata[cadence]", quote.cadence);
  params.set("metadata[monthly_credits]", String(quote.monthlyCredits));
  params.set("subscription_data[metadata][user_id]", input.userId.trim());
  params.set("subscription_data[metadata][company_count]", String(quote.companyCount));
  params.set("subscription_data[metadata][cadence]", quote.cadence);
  params.set("subscription_data[metadata][monthly_credits]", String(quote.monthlyCredits));
  return params;
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = aHex.trim().toLowerCase();
  const b = bHex.trim().toLowerCase();
  if (a.length !== b.length || a.length === 0 || !/^[0-9a-f]+$/.test(a) || !/^[0-9a-f]+$/.test(b)) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

const WEBHOOK_TOLERANCE_SECONDS = 300;

export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<{ valid: boolean; reason?: string }> {
  if (!signatureHeader || !webhookSecret) {
    return { valid: false, reason: "missing_signature_or_secret" };
  }
  const parts = signatureHeader.split(",").map((part) => part.trim());
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === "t") {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed > 0) timestamp = Math.floor(parsed);
    } else if (key === "v1" && val) {
      signatures.push(val);
    }
  }
  if (timestamp === null || signatures.length === 0) {
    return { valid: false, reason: "malformed_header" };
  }
  if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS) {
    return { valid: false, reason: "timestamp_out_of_tolerance" };
  }

  const encoder = new TextEncoder();
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(webhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await globalThis.crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    encoder.encode(`${timestamp}.${rawBody}`),
  );
  const expectedHex = bytesToHex(digest);
  const matched = signatures.some((sig) => timingSafeHexEqual(sig, expectedHex));
  return matched ? { valid: true } : { valid: false, reason: "signature_mismatch" };
}

export type StripeFulfillmentAction =
  | {
      kind: "grant_credits";
      eventId: string;
      userId: string;
      customerId: string | null;
      credits: number;
      packId: CreditTopupPackId;
      sessionId: string;
    }
  | {
      kind: "activate_subscription";
      eventId: string;
      userId: string;
      customerId: string | null;
      subscriptionId: string | null;
      companyCount: number;
      cadence: ScanCadence;
      monthlyCredits: number;
    }
  | {
      kind: "renew_subscription_credits";
      eventId: string;
      customerId: string | null;
      subscriptionId: string | null;
      invoiceId: string;
      userId: string | null;
      monthlyCredits: number | null;
    }
  | {
      kind: "cancel_subscription";
      eventId: string;
      customerId: string | null;
      subscriptionId: string;
    };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseIntString(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function parseCadence(value: unknown): ScanCadence | null {
  return value === "weekly" || value === "every_other_day" || value === "daily" ? value : null;
}

export function parseStripeFulfillmentEvent(payload: unknown): StripeFulfillmentAction | null {
  const root = asRecord(payload);
  const eventId = asString(root?.["id"]);
  const type = asString(root?.["type"]);
  const data = asRecord(root?.["data"]);
  const obj = asRecord(data?.["object"]);
  if (!eventId || !type || !obj) return null;

  const meta = asRecord(obj["metadata"]);
  const customerId = asString(obj["customer"]);

  if (type === "checkout.session.completed") {
    const mode = asString(obj["mode"]);
    const userId = asString(meta?.["user_id"]) ?? asString(obj["client_reference_id"]);
    const sessionId = asString(obj["id"]);
    if (!userId || !sessionId) return null;

    if (mode === "payment") {
      if (asString(obj["payment_status"]) !== "paid") return null;
      const packId = asString(meta?.["pack_id"]) as CreditTopupPackId | null;
      const pack = CREDIT_TOPUP_PACKS.find((p) => p.id === packId);
      const credits = pack?.credits ?? parseIntString(meta?.["credits"]);
      if (!pack || !credits || credits <= 0) return null;
      return {
        kind: "grant_credits",
        eventId,
        userId,
        customerId,
        credits,
        packId: pack.id,
        sessionId,
      };
    }

    if (mode === "subscription") {
      const companyCount = parseIntString(meta?.["company_count"]) ?? 5;
      const cadence = parseCadence(meta?.["cadence"]) ?? "weekly";
      const quote = quoteMonitoringPlan({ companyCount, cadence });
      const monthlyCredits = parseIntString(meta?.["monthly_credits"]) ?? quote.monthlyCredits;
      return {
        kind: "activate_subscription",
        eventId,
        userId,
        customerId,
        subscriptionId: asString(obj["subscription"]),
        companyCount: quote.companyCount,
        cadence: quote.cadence,
        monthlyCredits,
      };
    }
    return null;
  }

  if (type === "invoice.paid") {
    const invoiceId = asString(obj["id"]);
    const billingReason = asString(obj["billing_reason"]);
    if (!invoiceId || billingReason === "subscription_create") {
      // Avoid double-granting when checkout.session.completed handles initial checkout.
      return null;
    }
    const subDetails = asRecord(obj["subscription_details"]);
    const subMeta = asRecord(subDetails?.["metadata"]);
    return {
      kind: "renew_subscription_credits",
      eventId,
      customerId,
      subscriptionId: asString(obj["subscription"]),
      invoiceId,
      userId: asString(subMeta?.["user_id"]) ?? asString(meta?.["user_id"]),
      monthlyCredits:
        parseIntString(subMeta?.["monthly_credits"]) ?? parseIntString(meta?.["monthly_credits"]),
    };
  }

  if (type === "customer.subscription.deleted") {
    const subscriptionId = asString(obj["id"]);
    if (!subscriptionId) return null;
    return {
      kind: "cancel_subscription",
      eventId,
      customerId,
      subscriptionId,
    };
  }

  return null;
}

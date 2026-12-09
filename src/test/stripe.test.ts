import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildStripeCheckoutParams,
  parseStripeFulfillmentEvent,
  verifyStripeWebhookSignature,
} from "@/lib/stripe";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto });
}

async function signPayload(payload: string, secret: string, timestamp: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${payload}`),
  );
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `t=${timestamp},v1=${hex}`;
}

describe("Stripe Checkout builders & Web Crypto webhooks", () => {
  it("builds form-encoded Checkout params for subscriptions and one-time credit packs", () => {
    const sub = buildStripeCheckoutParams({
      kind: "subscription",
      userId: "user_123",
      customerEmail: "sec@acme.test",
      companyCount: 25,
      cadence: "every_other_day",
      successUrl: "https://boomerindex.com/?checkout=success",
      cancelUrl: "https://boomerindex.com/?checkout=cancel",
    });
    expect(sub.get("mode")).toBe("subscription");
    expect(sub.get("client_reference_id")).toBe("user_123");
    expect(sub.get("line_items[0][price_data][unit_amount]")).toBe("14900");
    expect(sub.get("metadata[monthly_credits]")).toBe("500");

    const topup = buildStripeCheckoutParams({
      kind: "topup",
      userId: "user_123",
      packId: "pack-5",
      successUrl: "https://boomerindex.com/?topup=ok",
      cancelUrl: "https://boomerindex.com/?topup=cancel",
    });
    expect(topup.get("mode")).toBe("payment");
    expect(topup.get("line_items[0][price_data][unit_amount]")).toBe("14900");
    expect(topup.get("metadata[credits]")).toBe("500");
    expect(topup.get("metadata[pack_id]")).toBe("pack-5");
  });

  it("verifies valid Stripe-Signature headers and rejects tampered/expired/wrong-secret signatures", async () => {
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const secret = "whsec_test_secret_value";
    const now = 1_765_235_000;
    const header = await signPayload(body, secret, now - 30);

    expect(await verifyStripeWebhookSignature(body, header, secret, now)).toEqual({ valid: true });
    expect(await verifyStripeWebhookSignature(`${body} `, header, secret, now)).toEqual({
      valid: false,
      reason: "signature_mismatch",
    });
    expect(await verifyStripeWebhookSignature(body, header, "wrong_secret", now)).toEqual({
      valid: false,
      reason: "signature_mismatch",
    });
    expect(await verifyStripeWebhookSignature(body, header, secret, now + 500)).toEqual({
      valid: false,
      reason: "timestamp_out_of_tolerance",
    });
    expect(await verifyStripeWebhookSignature(body, null, secret, now)).toEqual({
      valid: false,
      reason: "missing_signature_or_secret",
    });
  });

  it("parses idempotent Stripe fulfillment events across top-ups, subscriptions, renewals, and cancellations", () => {
    expect(
      parseStripeFulfillmentEvent({
        id: "evt_topup",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_1",
            mode: "payment",
            payment_status: "paid",
            customer: "cus_1",
            client_reference_id: "user_1",
            metadata: { kind: "topup", pack_id: "single-scan", credits: "100", user_id: "user_1" },
          },
        },
      }),
    ).toEqual({
      kind: "grant_credits",
      eventId: "evt_topup",
      userId: "user_1",
      customerId: "cus_1",
      credits: 100,
      packId: "single-scan",
      sessionId: "cs_1",
    });

    expect(
      parseStripeFulfillmentEvent({
        id: "evt_sub",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_2",
            mode: "subscription",
            customer: "cus_1",
            subscription: "sub_1",
            client_reference_id: "user_1",
            metadata: { company_count: "50", cadence: "daily", monthly_credits: "1200" },
          },
        },
      }),
    ).toEqual({
      kind: "activate_subscription",
      eventId: "evt_sub",
      userId: "user_1",
      customerId: "cus_1",
      subscriptionId: "sub_1",
      companyCount: 50,
      cadence: "daily",
      monthlyCredits: 1200,
    });

    // Initial subscription_create invoice must be skipped to avoid double grant
    expect(
      parseStripeFulfillmentEvent({
        id: "evt_inv_init",
        type: "invoice.paid",
        data: { object: { id: "in_1", billing_reason: "subscription_create", customer: "cus_1" } },
      }),
    ).toBeNull();

    expect(
      parseStripeFulfillmentEvent({
        id: "evt_inv_renew",
        type: "invoice.paid",
        data: {
          object: {
            id: "in_2",
            billing_reason: "subscription_cycle",
            customer: "cus_1",
            subscription: "sub_1",
            subscription_details: { metadata: { user_id: "user_1", monthly_credits: "500" } },
          },
        },
      }),
    ).toEqual({
      kind: "renew_subscription_credits",
      eventId: "evt_inv_renew",
      customerId: "cus_1",
      subscriptionId: "sub_1",
      invoiceId: "in_2",
      userId: "user_1",
      monthlyCredits: 500,
    });

    expect(
      parseStripeFulfillmentEvent({
        id: "evt_cancel",
        type: "customer.subscription.deleted",
        data: { object: { id: "sub_1", customer: "cus_1" } },
      }),
    ).toEqual({
      kind: "cancel_subscription",
      eventId: "evt_cancel",
      customerId: "cus_1",
      subscriptionId: "sub_1",
    });
  });
});

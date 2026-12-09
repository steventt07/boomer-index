import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractDeclaredFeedUrl, isSafePublicHttpsUrl, parseStatusFeed } from "@/lib/status-page";

const NOW = Date.parse("2026-12-03T00:00:00Z");

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isSafePublicHttpsUrl", () => {
  it("accepts public https URLs and rejects unsafe schemes, local hosts, IPs, ports, and credentials", () => {
    expect(isSafePublicHttpsUrl("https://status.example.com/incidents")).toBe(true);
    expect(isSafePublicHttpsUrl("https://status.example.com:443")).toBe(true);
    expect(isSafePublicHttpsUrl("http://status.example.com")).toBe(false);
    expect(isSafePublicHttpsUrl("https://localhost/status")).toBe(false);
    expect(isSafePublicHttpsUrl("https://internal.local/status")).toBe(false);
    expect(isSafePublicHttpsUrl("https://svc.internal/status")).toBe(false);
    expect(isSafePublicHttpsUrl("https://127.0.0.1/status")).toBe(false);
    expect(isSafePublicHttpsUrl("https://[::1]/status")).toBe(false);
    expect(isSafePublicHttpsUrl("https://status.example.com:8443")).toBe(false);
    expect(isSafePublicHttpsUrl("https://user:pass@status.example.com")).toBe(false);
  });
});

describe("extractDeclaredFeedUrl", () => {
  it("prefers alternate Atom links over RSS, resolves relative paths, and blocks cross-origin or non-alternate links", () => {
    const html = `
      <html><head>
        <link rel="stylesheet" href="/style.css" />
        <link rel="alternate" type="application/rss+xml" href="/history.rss" />
        <link rel="alternate" type="application/atom+xml" href="/history.atom" />
      </head></html>
    `;
    expect(extractDeclaredFeedUrl(html, "https://status.example.com")).toBe(
      "https://status.example.com/history.atom",
    );

    const rssOnly = `<link rel="alternate" type="application/rss+xml" href="incidents.rss">`;
    expect(extractDeclaredFeedUrl(rssOnly, "https://status.example.com")).toBe(
      "https://status.example.com/incidents.rss",
    );

    const crossOrigin = `<link rel="alternate" type="application/atom+xml" href="https://other.example/feed.atom">`;
    expect(extractDeclaredFeedUrl(crossOrigin, "https://status.example.com")).toBeNull();
    expect(extractDeclaredFeedUrl(html, "http://status.example.com")).toBeNull();
  });
});

describe("parseStatusFeed", () => {
  it("parses Atom entries and RSS items, skips maintenance and out-of-window entries, and dedupes", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>Major database outage in US-East &amp; API errors</title>
        <published>2026-11-20T12:00:00Z</published>
        <link rel="alternate" href="/incidents/100" />
      </entry>
      <entry>
        <title>Major database outage in US-East &amp; API errors</title>
        <published>2026-11-20T12:00:00Z</published>
        <link rel="alternate" href="/incidents/100" />
      </entry>
      <entry>
        <title>Scheduled maintenance window for storage cluster</title>
        <published>2026-11-22T01:00:00Z</published>
        <link rel="alternate" href="/incidents/101" />
      </entry>
      <entry>
        <title>Expired incident</title>
        <published>2023-01-01T00:00:00Z</published>
        <link rel="alternate" href="/incidents/old" />
      </entry>
      <entry>
        <title>Future incident</title>
        <published>2027-01-01T00:00:00Z</published>
        <link rel="alternate" href="/incidents/future" />
      </entry>
      <item>
        <title>Elevated webhook delivery latency</title>
        <pubDate>Tue, 10 Nov 2026 08:30:00 GMT</pubDate>
        <link>https://status.example.com/incidents/99</link>
      </item>
    </feed>`;

    const parsed = parseStatusFeed(
      xml,
      "https://status.example.com/history.atom",
      NOW,
      "https://status.example.com",
    );
    expect(parsed).toEqual([
      {
        date: "2026-11-20",
        summary: "Major database outage in US-East & API errors",
        sourceUrl: "https://status.example.com/incidents/100",
        severity: "major",
      },
      {
        date: "2026-11-10",
        summary: "Elevated webhook delivery latency",
        sourceUrl: "https://status.example.com/incidents/99",
        severity: "minor",
      },
    ]);
  });
});

describe("fetchStatusPageRecords", () => {
  it("discovers declared feed, returns parsed outages, and caches within 6h", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === "https://status.example.com") {
        return new Response(
          '<link rel="alternate" type="application/atom+xml" href="/feed.atom">',
          { status: 200 },
        );
      }
      if (target === "https://status.example.com/feed.atom") {
        return new Response(
          `<feed><entry><title>Major API Outage</title><published>2026-11-18T10:00:00Z</published><link href="/inc/1" /></entry></feed>`,
          { status: 200 },
        );
      }
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchStatusPageRecords } = await import("@/lib/status-page.server");
    const first = await fetchStatusPageRecords("https://status.example.com", NOW);
    expect(first).toEqual({
      statusPageUrl: "https://status.example.com",
      feedUrl: "https://status.example.com/feed.atom",
      outages: [
        {
          date: "2026-11-18",
          summary: "Major API Outage",
          sourceUrl: "https://status.example.com/inc/1",
          severity: "major",
        },
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const cached = await fetchStatusPageRecords("https://status.example.com", NOW + 60_000);
    expect(cached).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("blocks cross-origin feed redirects and handles oversized or failing responses safely", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === "https://status.redirect.example") {
        return new Response(
          '<link rel="alternate" type="application/atom+xml" href="/feed.atom">',
          { status: 200 },
        );
      }
      if (target === "https://status.redirect.example/feed.atom") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/feed.atom" },
        });
      }
      if (target === "https://status.huge.example") {
        return new Response("x", {
          status: 200,
          headers: { "content-length": String(3 * 1024 * 1024) },
        });
      }
      return new Response("", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchStatusPageRecords } = await import("@/lib/status-page.server");
    expect(await fetchStatusPageRecords("https://status.redirect.example", NOW)).toBeNull();
    expect(await fetchStatusPageRecords("https://status.huge.example", NOW)).toBeNull();
    expect(await fetchStatusPageRecords("https://status.down.example", NOW)).toBeNull();
  });
});

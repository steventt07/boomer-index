import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cardLogoSvg, readCardLogos } from "@/lib/card-logos";
import { serverCardLogos } from "@/lib/card-logos.server";
import { localCompanyIcon } from "@/lib/logos";
import { buildRoastCardSvg } from "@/lib/roast-card";
import { SAMPLE_ROASTS } from "@/lib/roasts-fixtures";
import {
  buildUnscoredBadgeSvg,
  buildUnscoredCardSvg,
  buildUnscoredCompareCardSvg,
} from "@/lib/share-card";

const file = (path: string) => new Response(new Uint8Array(readFileSync("public" + path)));

describe("portable company marks", () => {
  it("reads only the allowlisted assets once, including a local copy of a saved brand", async () => {
    const fetchAsset = vi.fn(async (request: Request) => file(new URL(request.url).pathname));
    const request = Object.assign(new Request("https://visitor.example/api/public/card"), {
      runtime: { cloudflare: { env: { ASSETS: { fetch: fetchAsset } } } },
    });
    const domains = ["amazon.com", "abc.xyz"];
    const logos = await serverCardLogos(request, [
      ...domains,
      "amazon.com",
      "mistral.ai.evil.example",
      "../openai.com",
      "https://google.com",
    ]);
    expect(fetchAsset.mock.calls.map(([r]) => r.url)).toEqual(
      domains.map((d) => "https://boomerindex.com" + localCompanyIcon(d)),
    );
    expect(logos.size).toBe(2);
    for (const domain of domains) {
      expect(logos.get(domain)).toContain(
        readFileSync("public" + localCompanyIcon(domain)).toString("base64"),
      );
    }
    expect(logos.get("abc.xyz")).toMatch(/^data:image\/jpeg;base64,/);
    expect(buildUnscoredBadgeSvg("amazon.com", logos)).toContain(logos.get("amazon.com"));
    expect(buildUnscoredCardSvg("amazon.com", { logos })).toContain(logos.get("amazon.com"));
    const both = buildUnscoredCompareCardSvg("amazon.com", "abc.xyz", { logos });
    for (const domain of domains) expect(both).toContain(logos.get(domain));
  });

  it("keeps other marks when a file is unavailable, too large or the wrong type", async () => {
    const logos = await readCardLogos(
      ["openai.com", "mistral.ai", "meta.com", "amazon.com", "ebay.com"],
      async (path) => {
        if (path.includes("openai.com")) throw new Error("offline");
        if (path.includes("mistral.ai")) return new Response("missing", { status: 404 });
        if (path.includes("meta.com")) return new Response('<svg onload="test()">');
        if (path.includes("amazon.com")) return new Response(new Uint8Array(36001));
        return file(path);
      },
    );
    expect([...logos.keys()]).toEqual(["ebay.com"]);
    const withoutBinding = await serverCardLogos(new Request("https://boomerindex.com/"), [
      "openai.com",
    ]);
    expect(withoutBinding.size).toBe(0);
  });

  it("keeps arbitrary URLs, vector code and attributes out of exported artwork", () => {
    for (const value of [
      "https://remote.example/mark.png",
      "data:image/svg+xml;base64,AAAA",
      'data:image/png;base64,AAAA" onload="x',
    ]) {
      expect(cardLogoSvg(new Map([["a.test", value]]), "a.test", 0, 0, 20)).toBe("");
    }
    const roast = SAMPLE_ROASTS[0]!;
    const svg = buildRoastCardSvg(
      roast,
      new Map([[roast.company.domain, "data:image/png;base64,AAAA"]]),
    );
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    expect(svg).toContain("A visitor’s joke");
  });
});

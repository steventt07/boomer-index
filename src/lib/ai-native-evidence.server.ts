// Public, dated review inputs. Keep the whole catalogue off the client. Saved
// reports contain the evidence and attribution for their own domain only.
import products from "./ai-native/products.json";
import deployments from "./ai-native/deployments.json";
import epoch from "./ai-native/epoch.json";
import coverage from "./ai-native/coverage-2026-12-27.json";
import type { AiNativeEvidence } from "./scoring";

const catalogue = new Map<string, AiNativeEvidence>();

export function aiEvidenceFor(domain: string) {
  return catalogue.get(domain.trim().toLowerCase());
}

function review(domain: string, reviewedOn?: string) {
  const evidence: AiNativeEvidence = catalogue.get(domain) ?? { domain, reviewedOn: epoch.asOf };
  if (reviewedOn) evidence.reviewedOn = reviewedOn;
  catalogue.set(domain, evidence);
  return evidence;
}

for (const [domain, product] of Object.entries(products)) review(domain).product = product;
for (const [domain, deployment] of Object.entries(deployments))
  review(domain).deployment = deployment;

// The second review covers only domains without a qualifying v12 input.
// Preserve earlier product exclusions and the original dates for all other domains.
for (const [domain, product] of Object.entries(coverage.products))
  review(domain, coverage.reviewedOn).product = product;
for (const [domain, deployment] of Object.entries(coverage.deployments))
  review(domain, coverage.reviewedOn).deployment = deployment;
for (const [domain, neutral] of Object.entries(coverage.neutral))
  review(domain, coverage.reviewedOn).neutral = neutral;

// Exact named developers only. Never inherit another company's model from a
// shared suffix, investment, reseller arrangement or product alias.
for (const [developer, domain] of Object.entries(epoch.developers)) {
  const best = epoch.models
    .filter((m) => m.developer.split(",").includes(developer))
    .sort((a, b) => b.eci - a.eci)[0];
  if (!best) continue;
  review(domain).model = {
    name: best.name,
    developer: best.developer,
    date: best.date,
    below: epoch.models.filter((m) => m.eci < best.eci).length,
    tied: epoch.models.filter((m) => m.eci === best.eci).length,
    total: epoch.models.length,
    source: epoch.source,
  };
}

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ROAST_DISCLAIMER, STANCE_EXPLAINER, type RoastCompany } from "@/lib/roasts";
import type { CompanyRoastData } from "@/lib/company-page.functions";
import { sanitizeText } from "@/lib/safe-text";
import { HeatLogo } from "../parts";
import { Composer } from "./composer";
import { CrowdMeter } from "./crowd-meter";
import { RoastFeed } from "./feed";
import { crowdOptions, feedOptions } from "./feed-data";

/** The roast part of a company page. Nothing at all until roasts are switched on. */
export function CompanyRoasts({
  company,
  initial,
}: {
  company: RoastCompany;
  initial: CompanyRoastData;
}) {
  // The same reads as the parts below, already filled in by the page.
  const { data } = useInfiniteQuery({
    ...feedOptions({ sort: "hot", domain: company.domain }),
    initialData: { pages: [initial.feed], pageParams: [undefined] },
  });
  useQuery({ ...crowdOptions(company.domain), initialData: initial.crowd });
  if (!data.pages[0]?.enabled) return null;
  return (
    <section id="roasts" className="bi-part bi-roasts" aria-labelledby="roasts-title">
      <div className="bi-part-head">
        <h2 id="roasts-title" className="bi-display flex items-center gap-2">
          <HeatLogo
            src={company.logo}
            domain={company.domain}
            name={company.name}
            score={company.score}
          />
          <span>Letters to {sanitizeText(company.name, 80)}</span>
        </h2>
        <p>{STANCE_EXPLAINER}</p>
        <p>{ROAST_DISCLAIMER}</p>
      </div>
      <div>
        <CrowdMeter company={company} />
        <Composer company={company} />
        {/* What we found comes right after this, so the jokes don't push it far down. */}
        <RoastFeed domain={company.domain} first={3} />
      </div>
    </section>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { CompanyReportPage } from "@/components/company-report-page";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { getCompanyPageData } from "@/lib/company-page.functions";
import { buildCompanyPageHead } from "@/lib/company-seo";

export const Route = createFileRoute("/company/$domain")({
  staticData: { sitemap: false },
  loader: async ({ params }) => await getCompanyPageData({ data: { domain: params.domain } }),
  head: ({ loaderData, params }) => {
    const domain = loaderData?.domain ?? params.domain;
    const result = loaderData?.lookup.ok ? loaderData.lookup.result : null;
    const seo = buildCompanyPageHead(domain, result);
    return {
      meta: seo.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, ...seo.links],
    };
  },
  component: CompanyRouteAlias,
});

function CompanyRouteAlias() {
  return <CompanyReportPage data={Route.useLoaderData()} />;
}

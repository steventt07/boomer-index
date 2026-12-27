import { createFileRoute } from "@tanstack/react-router";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { MyAccount } from "@/components/heat/roasts/my-account";
import { NotOpen, RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { accountHead } from "@/lib/roast-seo";
import { getRoastFeed } from "@/lib/roasts.functions";

export const Route = createFileRoute("/account")({
  staticData: { sitemap: false },
  loader: async () => ({ enabled: (await getRoastFeed({ data: { sort: "new" } })).enabled }),
  head: () => {
    const head = accountHead();
    return {
      meta: head.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...head.links],
    };
  },
  component: AccountPage,
});

function AccountPage() {
  if (!Route.useLoaderData().enabled) return <NotOpen />;
  return (
    <RoastShell>
      <MyAccount />
    </RoastShell>
  );
}

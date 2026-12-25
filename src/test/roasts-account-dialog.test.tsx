import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AccountButton, RoasterProvider } from "@/components/heat/roasts/account";

// After a new release the old page can ask for a file that is no longer there.
vi.mock("@/components/heat/roasts/account-dialog", () => {
  throw new Error("Failed to fetch dynamically imported module");
});
vi.mock("@/lib/roasts.functions", () => ({
  getRoaster: async () => ({ enabled: true, roaster: null }),
}));

it("keeps the page and says what to do when the sign-in dialog can't be loaded", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RoasterProvider>
        <p>The page</p>
        <AccountButton />
      </RoasterProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText("Sign in"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Reload the page/);
  expect(screen.getByText("The page")).toBeInTheDocument();
});

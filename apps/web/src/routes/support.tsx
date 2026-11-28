import { i18n } from "@moonx/i18n";
import { createFileRoute } from "@tanstack/react-router";
import blocks from "../content/support.md";
import { ContentPageScreen } from "../screens/ContentPage";

/**
 * `/support`: 30 Support (SDD 4章), built into its own HTML at build time (vite.config.ts), so
 * its title is in the route's head rather than set once the page runs.
 */
export const Route = createFileRoute("/support")({
  head: () => ({
    meta: [
      {
        title: i18n.t("app:documentTitle", {
          page: i18n.t("app:pages.support"),
        }),
      },
    ],
  }),
  component: Page,
});

function Page() {
  return <ContentPageScreen kind="support" blocks={blocks} />;
}

import {
  Button,
  Heading,
  Prose,
  type ProseBlock,
  PublicPattern,
  PublicSection,
  Stack,
} from "@moonx/ui-web";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { PageLinks } from "../components/PageLinks";
import { StandaloneFrame } from "../components/StandaloneFrame";
import { useSignedInHome } from "../components/signedInHome";
import { useDocumentTitle } from "../lib/title";

/**
 * 29 Privacy Policy and 30 Support (design-spec 3.1, pattern J): the page's title and its
 * text, which is the Markdown in `src/content/` (SDD 9章「規約のページの本文」). Built
 * into HTML at build time (ADR-004); anyone opens it, signed in or not. The top bar's
 * Log in turns into Back to moonx once the browser has asked whether someone is signed
 * in and they are; the built page, and so a visitor whose answer has not come or failed,
 * has Log in (design-spec 6.16).
 */
export function ContentPageScreen({
  kind,
  blocks,
}: {
  kind: "privacy" | "support";
  blocks: ProseBlock[];
}) {
  const { t } = useTranslation(["app", "landing"]);
  const navigate = useNavigate();
  const title = t(`app:pages.${kind}`);
  const home = useSignedInHome();
  // The route's head names the built page; this names it again after a screen left for
  // it, which gives back the title it found when it goes.
  useDocumentTitle(title);
  return (
    <StandaloneFrame>
      <PublicPattern
        action={
          home === undefined ? (
            <Button
              variant="secondary"
              onPress={() => void navigate({ to: "/login" })}
            >
              {t("landing:logIn")}
            </Button>
          ) : (
            <Button
              variant="secondary"
              onPress={() => void navigate({ href: home })}
            >
              {t("landing:backToApp")}
            </Button>
          )
        }
        footerLinks={<PageLinks />}
      >
        <PublicSection layout="stack">
          <Stack gap="space-400">
            <Heading level={1} variant="display-2">
              {title}
            </Heading>
            <Prose blocks={blocks} />
          </Stack>
        </PublicSection>
      </PublicPattern>
    </StandaloneFrame>
  );
}

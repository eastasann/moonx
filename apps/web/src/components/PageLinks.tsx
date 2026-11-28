import { Link } from "@moonx/ui-web";
import { useTranslation } from "react-i18next";

/**
 * The quiet links to 29 Privacy Policy and 30 Support in the foot of 1, 2, 29 and 30
 * (design-spec 3.1, 6.16).
 */
export function PageLinks() {
  const { t } = useTranslation(["app"]);
  return (
    <>
      <Link isQuiet href="/privacy">
        {t("app:pages.privacy")}
      </Link>
      <Link isQuiet href="/support">
        {t("app:pages.support")}
      </Link>
    </>
  );
}

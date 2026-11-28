import type { ReactNode } from "react";
import { Density } from "../internal/Density";
import { BottomBar } from "../internal/frame";
import { useIsNarrow } from "../internal/useIsNarrow";
import { PageFoot } from "./PublicPattern";
import * as styles from "./patterns.css";

export interface FocusPatternProps {
  /** The title of the one decision or form ("Record a decision", "Log in"). */
  header: ReactNode;
  /**
   * The material to decide on first, then the fields (4.1 B: material above, input
   * below), each a child, apart by the section's gap.
   */
  children: ReactNode;
  /**
   * The main action, and a quiet Cancel before it: at the end under the fields, fixed to
   * the bottom on a phone, where they share the bar's width equally (4.3,
   * s19-decision.html .formbar).
   */
  actions?: ReactNode;
  /**
   * 2's foot: "moonx" and the quiet links to 29 and 30 ("Privacy Policy", "Support"),
   * under the actions; on a phone under the form, the actions held below it.
   */
  footerLinks?: ReactNode;
}

/**
 * Pattern B, focused (design-spec 4.1, s19-decision.html): one decision or one form (2,
 * 19). One column of the form's width at every width; on a phone the actions are fixed
 * to the bottom.
 */
export function FocusPattern({
  header,
  children,
  actions,
  footerLinks,
}: FocusPatternProps) {
  const isNarrow = useIsNarrow();
  const foot = footerLinks != null && (
    <PageFoot column="form" links={footerLinks} />
  );
  return (
    <Density density="spacious">
      <div className={styles.root}>
        <div className={styles.focusPage({ hasActionRow: actions != null })}>
          <div className={styles.focusHeader}>{header}</div>
          <div className={styles.focusContent}>{children}</div>
        </div>
        {isNarrow && foot}
        {actions != null && (
          <BottomBar isPhoneOnly isShared column="form">
            {actions}
          </BottomBar>
        )}
        {!isNarrow && foot}
      </div>
    </Density>
  );
}

import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { navigate } from "../router";

/** A link inside the app. Everything a browser does with links (new tab, copy) keeps working. */
export default function Link({
  href,
  onClick,
  replace,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  readonly href: string;
  readonly replace?: boolean;
}) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          rest.target
        )
          return;
        event.preventDefault();
        navigate(href, replace ? { replace } : {});
      }}
    />
  );
}

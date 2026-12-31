import { useMemo } from "react";
import { back, navigate, useLocation } from "../router";

export const useRouter = () =>
  useMemo(
    () => ({
      push: (href: string) => navigate(href),
      replace: (href: string) => navigate(href, { replace: true }),
      back: () => back("/"),
      refresh: () => {},
      prefetch: () => {},
    }),
    [],
  );
export const usePathname = (): string => useLocation().pathname;
export const useSearchParams = (): URLSearchParams =>
  useLocation().searchParams;

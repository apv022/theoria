import { openOverlay } from "../router";
import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { toast as kitToast } from "../../vendor/ui-kit/js/toast.js";
import { choose } from "../../vendor/ui-kit/js/choice.js";
import { explain } from "../api";

export { confirm as ask } from "../../vendor/ui-kit/js/dialog.js";
export { choose };

export const say = (
  message: string,
  action?: { label: string; onAction?: () => void },
): void => {
  kitToast(message, action ? { action, timeout: 9000 } : {});
};
export const complain = (reason: unknown): void => {
  kitToast(explain(reason), { tone: "danger" });
};
/** Runs something and says so when it fails. */
export const attempt = async (
  work: () => Promise<unknown>,
): Promise<boolean> => {
  try {
    await work();
    return true;
  } catch (reason) {
    complain(reason);
    return false;
  }
};

export function Icon({ name }: { readonly name: string }) {
  return (
    <svg className="ui-icon" aria-hidden="true" focusable="false">
      <use href={`/icons.svg#${name}`} />
    </svg>
  );
}

type Variant = "primary" | "outline" | "quiet" | "danger" | "tonal";

export function Button({
  variant = "outline",
  icon,
  size,
  tone,
  busy,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly variant?: Variant;
  readonly icon?: string;
  readonly size?: "sm" | "md" | "lg";
  readonly tone?: "danger";
  readonly busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`ui-button ${rest.className ?? ""}`.trim()}
      data-variant={variant}
      data-size={size}
      data-tone={tone}
      aria-busy={busy || undefined}
      disabled={rest.disabled || busy}
    >
      {icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  variant = "quiet",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly icon: string;
  readonly label: string;
  readonly variant?: Variant;
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`ui-button ui-icon-button ${rest.className ?? ""}`.trim()}
      data-variant={variant}
      aria-label={label}
    >
      <Icon name={icon} />
    </button>
  );
}

/** A "More" button with a menu of things to do. */
export function More({
  label,
  items,
}: {
  readonly label: string;
  readonly items: readonly (
    | {
        readonly label: string;
        readonly hint?: string;
        readonly run: () => void;
      }
    | false
    | undefined
  )[];
}) {
  const list = items.filter((item) => item !== false && item !== undefined);
  if (!list.length) return null;
  return (
    <IconButton
      icon="more"
      label={label}
      aria-haspopup="menu"
      onClick={(event) => {
        void choose(event.currentTarget, {
          title: label,
          value: -1,
          options: list.map((item, value) => ({
            value,
            label: item.label,
            ...(item.hint ? { hint: item.hint } : {}),
          })),
        }).then((index) => {
          if (index !== null) list[index]?.run();
        });
      }}
    />
  );
}

/** A dialog that is open for as long as it is on the page. */
export function Dialog({
  title,
  onClose,
  footer,
  children,
  wide = false,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
  readonly wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => openOverlay(() => closing.current()), []);
  useEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    // Read from the title, unless a field asked for the focus. (React sets it before the dialog is open.)
    (
      dialog.querySelector<HTMLElement>("input, textarea, select") ??
      dialog.querySelector<HTMLElement>("h2")
    )?.focus();
    return () => {
      dialog.close();
      if (before?.isConnected) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="ui-dialog"
      data-ui-compact-sheet=""
      data-size={wide ? "wide" : undefined}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="ui-dialog-header">
        <h2 id={id} tabIndex={-1}>
          {title}
        </h2>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      <div className="ui-dialog-body">{children}</div>
      {footer ? <div className="ui-dialog-footer">{footer}</div> : null}
    </dialog>
  );
}

export function Empty({
  title,
  children,
  actions,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {actions ? (
        <div className="ui-actions" data-align="center">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function PageHead({
  title,
  children,
  actions,
  up,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
  readonly up?: ReactNode;
}) {
  useEffect(() => {
    document.title = title === "Library" ? "Theoria" : `${title} · Theoria`;
  }, [title]);
  return (
    <header className="ui-page-head">
      <div className="ui-page-head-text">
        {up}
        <h1 tabIndex={-1}>{title}</h1>
        {children ? <p>{children}</p> : null}
      </div>
      {actions ? <div className="ui-actions">{actions}</div> : null}
    </header>
  );
}

export function Progress({
  percent,
  label,
}: {
  readonly percent: number;
  readonly label: string;
}) {
  return (
    <progress
      className="ui-progress"
      max={100}
      value={percent}
      aria-label={label}
    />
  );
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function ago(ms: number): string {
  const seconds = Math.round((ms - Date.now()) / 1000);
  for (const [unit, size] of [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ] as const)
    if (Math.abs(seconds) >= size)
      return unit === "day" && Math.abs(seconds) > 30 * size
        ? new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" })
        : relative.format(Math.round(seconds / size), unit);
  return "just now";
}

export const count = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;

export const size = (bytes: number): string =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1e6
      ? `${Math.round(bytes / 1e3)} KB`
      : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;

export function duration(iso: string | undefined): string | undefined {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(
    iso ?? "",
  );
  if (!match) return undefined;
  const [days, hours, minutes] = match
    .slice(1)
    .map((value) => Number(value ?? 0)) as [number, number, number];
  return (
    [
      days ? `${days} d` : "",
      hours ? `${hours} h` : "",
      minutes ? `${minutes} min` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

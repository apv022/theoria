declare module "*/ui-kit/js/toast.js" {
  export function toast(
    message: string,
    options?: {
      tone?: "default" | "danger" | "success";
      action?: { label: string; onAction?: () => void };
      timeout?: number;
    },
  ): { element: HTMLElement; dismiss: () => void };
}
declare module "*/ui-kit/js/dialog.js" {
  export function confirm(options: {
    title: string;
    body?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: "default" | "danger";
  }): Promise<boolean>;
}
declare module "*/ui-kit/js/choice.js" {
  export function choose<T>(
    anchor: HTMLElement,
    options: {
      title?: string;
      value?: T;
      options: readonly {
        value: T;
        label: string;
        hint?: string;
        disabled?: boolean;
      }[];
    },
  ): Promise<T | null>;
}
declare module "*/ui-kit/js/tip.js" {
  export function init(root?: ParentNode): () => void;
}
declare module "*.css";

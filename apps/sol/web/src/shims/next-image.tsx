import type { ImgHTMLAttributes } from "react";

export default function Image({
  priority: _priority,
  alt,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { readonly priority?: boolean }) {
  void _priority;
  return <img alt={alt ?? ""} {...rest} />;
}

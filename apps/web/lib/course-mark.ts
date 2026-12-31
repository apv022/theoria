/** "MATH 152" from "MATH 152: Calculus II", else the first letters of the title. */
export function mark(title: string): string {
  const code = /^\p{Lu}{2,5}[ -]?\d{1,4}\p{Lu}?\b/u.exec(title)?.[0];
  if (code) return code;
  const words = title
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 || /\p{Lu}/u.test(word));
  return (
    words.length > 1
      ? words.slice(0, 2).map((word) => [...word][0]!)
      : [...(words[0] ?? "?")].slice(0, 1)
  )
    .join("")
    .toUpperCase();
}

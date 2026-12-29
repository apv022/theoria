import { useEffect, useState } from "react";
import { assetUrl, type Course } from "../api";

const hue = (value: string): number => {
  let hash = 0;
  for (const character of value)
    hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return Math.abs(hash) % 6;
};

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

/** The course's own picture, or a plain cover in one of six colours that always is the same for a course. */
export function Cover({
  course,
}: {
  readonly course: Pick<Course, "key" | "title" | "cover" | "blob">;
}) {
  const src = course.cover ? assetUrl(course.blob, course.cover) : undefined;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const letters = mark(course.title);
  return (
    <div
      className="cover"
      data-hue={hue(course.key)}
      data-code={letters.length > 3 || undefined}
      aria-hidden="true"
    >
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span>{letters.replace(" ", "\n")}</span>
      )}
    </div>
  );
}

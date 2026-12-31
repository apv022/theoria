import { useEffect, useState } from "react";
import { assetUrl, type Course } from "../api";

import { mark } from "../../../../web/lib/course-mark";

const hue = (value: string): number => {
  let hash = 0;
  for (const character of value)
    hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return Math.abs(hash) % 6;
};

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

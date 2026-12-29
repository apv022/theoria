import { readUrl } from "../api";
import { navigate } from "../router";

/** The reader's addresses in this app. The website has its own. */
export const lessonAddress = (course: string, lesson: string): string =>
  readUrl(course, lesson);

export function lessonFromAddress(course: string): string | undefined {
  const [, route, id, lesson] = location.pathname.split("/");
  return route === "read" && lesson && decodeURIComponent(id!) === course
    ? decodeURIComponent(lesson)
    : undefined;
}

export const openLessonAddress = (href: string, replace = false): void =>
  navigate(href, { replace, keep: true });

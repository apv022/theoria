/**
 * The only place where the reader touches the address bar. A lesson changes without asking the server
 * for a page, so the course isn't read and parsed again and works the same with no network. Another
 * build of the reader replaces this file to use its own addresses.
 */
export const lessonAddress = (packageId: string, lessonId: string): string =>
  `/read/${encodeURIComponent(packageId)}/${encodeURIComponent(lessonId)}`;

export function lessonFromAddress(packageId: string): string | undefined {
  const [, route, id, lesson] = location.pathname.split("/");
  return route === "read" && lesson && decodeURIComponent(id!) === packageId
    ? decodeURIComponent(lesson)
    : undefined;
}

export const openLessonAddress = (href: string, replace = false): void =>
  history[replace ? "replaceState" : "pushState"](null, "", href);

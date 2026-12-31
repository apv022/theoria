import { act, type Course } from "../api";
import { refresh } from "../state";
import { ask, attempt, count, say } from "./ui";

export async function rollback(course: Course): Promise<void> {
  const to = course.previous?.version || "the version before";
  if (
    !(await ask({
      title: `Go back to ${course.previous?.version ? `version ${to}` : to}?`,
      body: `${course.title} is at version ${course.version || "without a number"} now. Your progress stays, and you can come back to this version the same way.`,
      confirmLabel: "Go back",
    }))
  )
    return;
  await attempt(async () => {
    const done = await act<{ to: string }>("rollback", { course: course.key });
    await refresh();
    say(
      `${course.title} is at version ${done.to || "without a number"} again.`,
    );
  });
}

export async function restartCourse(course: Course): Promise<void> {
  if (
    !(await ask({
      title: `Start ${course.title} again?`,
      body: "Your answers, scores and what you handed in are deleted on all your devices. Bookmarks and notes stay. To keep the old answers, save a backup in Settings first.",
      confirmLabel: "Delete and start again",
      tone: "danger",
    }))
  )
    return;
  await attempt(async () => {
    await act("restart", { course: course.key });
    await refresh();
    say(`${course.title} is new again.`);
  });
}

/** Returns true when the course is gone. */
export async function removeCourse(course: Course): Promise<boolean> {
  if (
    !(await ask({
      title: `Remove ${course.title}?`,
      body: `It leaves your library on all your devices${course.shared ? ` and is no longer offered to ${count(course.shared, "person", "people")}` : ""}. Your progress, bookmarks and notes are kept, in case you add it again.`,
      confirmLabel: "Remove",
      tone: "danger",
    }))
  )
    return false;
  return attempt(async () => {
    await act("remove", { course: course.key });
    await refresh();
    say(`${course.title} is removed.`);
  });
}

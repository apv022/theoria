import { activityKey, type ReaderLesson } from "@theoria/reader";
import type { LearnerProgress } from "@theoria/package-model";
import { useRef } from "react";

/** Local navigation never writes a learner's path or answers to the address bar. */
export function LessonMap({
  lesson,
  progress,
  jump,
}: {
  lesson: ReaderLesson;
  progress: LearnerProgress;
  jump: (lesson: string, activity: string) => void;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  const sections = lesson.activities.map((item, index) => ({
    id: item.id,
    label: item.title || `Part ${index + 1}`,
    done: !!progress.activities[activityKey(lesson.id, item.id)],
  }));
  if (!sections.length) return null;
  const next = sections.find((s) => !s.done);
  function visit(id: string) {
    if (panel.current) panel.current.open = false;
    jump(lesson.id, id);
  }
  return (
    <div className="lesson-map">
      <details
        ref={panel}
        onKeyDown={(event) => {
          if (event.key === "Escape" && panel.current?.open) {
            panel.current.open = false;
            panel.current.querySelector("summary")?.focus();
            event.stopPropagation();
          }
        }}
      >
        <summary>
          In this lesson{" "}
          <span>
            {sections.filter((s) => s.done).length} / {sections.length} complete
          </span>
        </summary>
        <ol>
          {sections.map((s, i) => (
            <li key={s.id}>
              <button type="button" onClick={() => visit(s.id)}>
                <span aria-hidden="true">
                  {s.done ? "✓" : String(i + 1).padStart(2, "0")}
                </span>
                {s.label}
                {s.done ? <small>Complete</small> : null}
              </button>
            </li>
          ))}
        </ol>
      </details>
      {next ? (
        <button type="button" onClick={() => visit(next.id)}>
          Next unfinished ↓
        </button>
      ) : null}
    </div>
  );
}

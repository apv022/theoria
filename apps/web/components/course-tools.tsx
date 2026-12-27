"use client";

import type { LearnerProgress } from "@theoria/package-model";
import {
  activityKey,
  courseSearchIndex,
  isBookmarked,
  lessonsOf,
  searchCourse,
  type ReaderStructure,
} from "@theoria/reader";
import { useDeferredValue, useMemo, useState } from "react";

type OpenPlace = (lessonId: string, activityId?: string) => void;

export function CourseSearch({
  course,
  onOpen,
}: {
  readonly course: ReaderStructure;
  readonly onOpen: OpenPlace;
}) {
  const [query, setQuery] = useState("");
  const searched = useDeferredValue(query);
  const active = searched.trim().length > 1;
  // Built the first time someone searches, not every time a course opens.
  const index = useMemo(
    () => (active ? courseSearchIndex(course) : []),
    [active, course],
  );
  const results = useMemo(
    () => (active ? searchCourse(index, searched) : []),
    [active, index, searched],
  );
  return (
    <search className="course-search">
      <label>
        <span>Search this course</span>
        <input
          type="search"
          value={query}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.stopPropagation();
            setQuery("");
          }}
        />
      </label>
      <p className="sr-only" role="status">
        {active
          ? results.length
            ? `${results.length} result${results.length === 1 ? "" : "s"}`
            : "Nothing found"
          : ""}
      </p>
      {active && results.length ? (
        <ul className="course-search-results">
          {results.map((result) => (
            <li key={`${result.lessonId}:${result.activityId ?? ""}`}>
              <button
                type="button"
                onClick={() => onOpen(result.lessonId, result.activityId)}
              >
                <strong>{result.activityTitle ?? result.lessonTitle}</strong>
                {result.activityTitle ? (
                  <small>{result.lessonTitle}</small>
                ) : null}
                <span>
                  {result.before}
                  <mark>{result.match}</mark>
                  {result.after}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : active ? (
        <p className="course-search-empty">
          Nothing in this course has all of these words.
        </p>
      ) : null}
    </search>
  );
}

export function BookmarkList({
  course,
  progress,
  onOpen,
}: {
  readonly course: ReaderStructure;
  readonly progress: LearnerProgress;
  readonly onOpen: OpenPlace;
}) {
  const places = lessonsOf(course).flatMap((lesson) => [
    ...(isBookmarked(progress, lesson.id)
      ? [{ key: lesson.id, lesson, activity: undefined }]
      : []),
    ...lesson.activities
      .filter((activity) =>
        isBookmarked(progress, activityKey(lesson.id, activity.id)),
      )
      .map((activity) => ({
        key: activityKey(lesson.id, activity.id),
        lesson,
        activity,
      })),
  ]);
  if (!places.length) return null;
  return (
    <details className="course-bookmarks">
      <summary>Bookmarks ({places.length})</summary>
      <ul>
        {places.map(({ key, lesson, activity }) => (
          <li key={key}>
            <button
              type="button"
              onClick={() => onOpen(lesson.id, activity?.id)}
            >
              {activity ? (activity.title ?? "Activity") : lesson.title}
              {activity ? <small>{lesson.title}</small> : null}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function BookmarkButton({
  marked,
  label,
  onToggle,
}: {
  readonly marked: boolean;
  readonly label: string;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="bookmark-button"
      aria-pressed={marked}
      aria-label={`Bookmark ${label}`}
      title={marked ? "Remove bookmark" : "Bookmark"}
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true">
        <path
          d="M2 1.5h12v17l-6-4.6-6 4.6z"
          fill={marked ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

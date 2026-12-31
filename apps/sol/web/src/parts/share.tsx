import { useEffect, useState } from "react";
import { act, explain, get, type Course } from "../api";
import { refresh, useApp } from "../state";
import { attempt, Button, Dialog, say } from "./ui";

interface Person {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
}

/** Chooses which contacts may take a course. */
export function ShareDialog({
  course,
  onClose,
}: {
  readonly course: Course;
  readonly onClose: () => void;
}) {
  const { state } = useApp();
  const [people, setPeople] = useState<readonly Person[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    get<Person[]>("/x/people").then(setPeople, (reason: unknown) =>
      setError(explain(reason)),
    );
  }, []);
  const shares = (state?.shares ?? []).filter(
    (share) => share.direction === "out" && share.key === course.key,
  );
  const older = shares.filter((share) => share.state === "older");
  const change = async (person: Person, on: boolean) => {
    setBusy(person.id);
    await attempt(() =>
      act(on ? "share" : "unshare", {
        course: course.key,
        people: [person.id],
      }),
    );
    await refresh();
    setBusy(undefined);
  };
  return (
    <Dialog
      title="Share this course"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <p>
        Who you choose can add <strong>{course.title}</strong> to their own
        Theoria. They get the course and nothing about your answers, scores or
        notes.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {people && !people.length ? (
        <p>
          You have no contacts in Sol yet. Pair with somebody in Sol first, then
          they show up here.
        </p>
      ) : null}
      {people?.length ? (
        <div className="ui-settings-group">
          {people.map((person) => {
            const on = shares.some((share) => share.person === person.id);
            return (
              <label className="ui-setting" key={person.id}>
                <span className="ui-setting-text">
                  <span className="ui-setting-title">{person.name}</span>
                </span>
                <input
                  className="ui-switch"
                  type="checkbox"
                  role="switch"
                  checked={on}
                  disabled={busy !== undefined}
                  onChange={(event) =>
                    void change(person, event.target.checked)
                  }
                />
              </label>
            );
          })}
        </div>
      ) : null}
      {older.length ? (
        <div className="ui-alert">
          <p>
            {older.map((share) => share.name).join(", ")} still{" "}
            {older.length === 1 ? "sees" : "see"} version{" "}
            {older[0]!.version || "from before"}.
          </p>
          <Button
            size="sm"
            onClick={() =>
              void attempt(async () => {
                await act("share", {
                  course: course.key,
                  people: older.map((share) => share.person),
                });
                await refresh();
                say("The new version is shared.");
              })
            }
          >
            Share the new version
          </Button>
        </div>
      ) : null}
      <p className="ui-hint">
        Turning it off stops the offer. A copy somebody already took stays
        theirs.
      </p>
    </Dialog>
  );
}

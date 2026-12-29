import { useRef, useState } from "react";
import { act, put } from "../api";
import { anyFile, look, pairedPhone, setLook, type Look } from "../look";
import { refresh, useApp } from "../state";
import {
  ask,
  attempt,
  choose,
  count,
  Dialog,
  Button,
  Icon,
  PageHead,
  say,
} from "../parts/ui";
import Link from "../shims/next-link";

const themes = [
  { value: "sol", label: "Like Sol", hint: "Follows what you chose in Sol" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;
export const textSizes = [
  { value: "small", label: "Small" },
  { value: "normal", label: "Normal" },
  { value: "large", label: "Large" },
  { value: "larger", label: "Larger" },
] as const;

function Choice<T extends string>({
  title,
  description,
  value,
  options,
  onChange,
}: {
  readonly title: string;
  readonly description?: string;
  readonly value: T;
  readonly options: readonly {
    readonly value: T;
    readonly label: string;
    readonly hint?: string;
  }[];
  readonly onChange: (value: T) => void;
}) {
  return (
    <button
      type="button"
      className="ui-setting"
      aria-haspopup="menu"
      onClick={(event) => {
        void choose(event.currentTarget, { title, value, options }).then(
          (next) => {
            if (next !== null) onChange(next);
          },
        );
      }}
    >
      <span className="ui-setting-text">
        <span className="ui-setting-title">{title}</span>
        {description ? (
          <span className="ui-setting-desc">{description}</span>
        ) : null}
      </span>
      <span className="ui-setting-value">
        {options.find((option) => option.value === value)?.label}
      </span>
      <Icon name="chevron-down" />
    </button>
  );
}

interface Restored {
  readonly courses: number;
  readonly records: number;
  readonly kept: number;
  readonly files: number;
}

export function Settings() {
  const { state } = useApp();
  const [value, setValue] = useState<Look>(look);
  const [restore, setRestore] = useState<{
    readonly file: string;
    readonly name: string;
    readonly found: Restored;
  }>();
  const input = useRef<HTMLInputElement>(null);
  const change = (next: Partial<Look>) => setValue(setLook(next));
  return (
    <main className="page page-narrow">
      <PageHead title="Settings" />
      <section className="ui-settings" aria-labelledby="s-look">
        <h2 className="ui-settings-title" id="s-look">
          Appearance
        </h2>
        <div className="ui-settings-group">
          <Choice
            title="Theme"
            value={value.theme}
            options={themes}
            onChange={(theme) => change({ theme })}
          />
          <Choice
            title="Text size in lessons"
            value={value.text}
            options={textSizes}
            onChange={(text) => change({ text })}
          />
          <label className="ui-setting">
            <span className="ui-setting-text">
              <span className="ui-setting-title">Wide lessons</span>
              <span className="ui-setting-desc">
                Use more of a large window. Long lines are harder to read.
              </span>
            </span>
            <input
              className="ui-switch"
              type="checkbox"
              role="switch"
              checked={value.wide}
              onChange={(event) => change({ wide: event.target.checked })}
            />
          </label>
        </div>
        <p className="ui-settings-foot">These are kept in this browser.</p>
      </section>

      <section className="ui-settings" aria-labelledby="s-data">
        <h2 className="ui-settings-title" id="s-data">
          Your records
        </h2>
        <div className="ui-settings-group">
          <a className="ui-setting" href="/x/backup" download="">
            <span className="ui-setting-text">
              <span className="ui-setting-title">Save a backup</span>
              <span className="ui-setting-desc">
                Answers, scores, handed-in files, bookmarks and notes of every
                course, in one file. The courses themselves are not in it.
              </span>
            </span>
            <Icon name="download" />
          </a>
          <button
            type="button"
            className="ui-setting"
            onClick={() => input.current?.click()}
          >
            <span className="ui-setting-text">
              <span className="ui-setting-title">Restore a backup</span>
              <span className="ui-setting-desc">
                Adds what is in the file. Newer work here stays.
              </span>
            </span>
            <Icon name="upload" />
          </button>
          {state?.orphans.map((item) => (
            <button
              key={item.key}
              type="button"
              className="ui-setting"
              data-tone="danger"
              onClick={() =>
                void ask({
                  title: `Delete your records of ${item.title}?`,
                  body: "The course is not in your library, but your answers and notes for it are still kept. Deleting them can't be undone.",
                  confirmLabel: "Delete",
                  tone: "danger",
                }).then(
                  (yes) =>
                    yes &&
                    attempt(async () => {
                      await act("remove", { course: item.key, records: true });
                      await refresh();
                    }),
                )
              }
            >
              <span className="ui-setting-text">
                <span className="ui-setting-title">
                  Delete records of {item.title}
                </span>
                <span className="ui-setting-desc">
                  This course is no longer in your library.
                </span>
              </span>
              <Icon name="trash" />
            </button>
          ))}
        </div>
        <input
          ref={input}
          type="file"
          accept={anyFile ? undefined : ".zip,application/zip"}
          hidden
          data-testid="restore-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void attempt(async () => {
              const sent = await put<{ file: string }>("/x/file", file);
              setRestore({
                file: sent.file,
                name: file.name,
                found: await act<Restored>(
                  "restore",
                  { file: sent.file },
                  { dry: true },
                ),
              });
            });
          }}
        />
        <p className="ui-settings-foot">
          Everything is kept in your Sol and stays in step on your own devices.
          Nobody else can read it, also not the people you share a course with.
        </p>
      </section>

      <section className="ui-settings" aria-labelledby="s-about">
        <h2 className="ui-settings-title" id="s-about">
          About
        </h2>
        <div className="ui-settings-group">
          <Link className="ui-setting" href="/shared" data-chevron="">
            <span className="ui-setting-text">
              <span className="ui-setting-title">Shared courses</span>
            </span>
            <span className="ui-setting-value">
              {state ? state.shares.length : ""}
            </span>
          </Link>
          <div className="ui-setting">
            <span className="ui-setting-text">
              <span className="ui-setting-title">Theoria {state?.version}</span>
              <span className="ui-setting-desc">
                Running on {state?.me.device || "this device"}
                {pairedPhone ? ", opened from here" : ""}. Reads courses in MCF
                1.0, 1.1 and the 1.2 candidate (mcf-go {state?.engine}).
              </span>
            </span>
          </div>
          <a
            className="ui-setting"
            href="/licences.txt"
            target="_blank"
            rel="noreferrer"
            data-chevron=""
          >
            <span className="ui-setting-text">
              <span className="ui-setting-title">Licences</span>
            </span>
          </a>
          {state?.skipped ? (
            <div className="ui-setting">
              <span className="ui-setting-text">
                <span className="ui-setting-title">
                  {count(state.skipped, "entry", "entries")} could not be read
                </span>
                <span className="ui-setting-desc">
                  Something in Theoria&apos;s storage is damaged or from a newer
                  version. It was left alone and everything else works.
                </span>
              </span>
            </div>
          ) : null}
        </div>
        <p className="ui-settings-foot">
          In a terminal: <code>sol do --help theoria</code>
        </p>
      </section>
      {restore ? (
        <Dialog
          title="Restore this backup?"
          onClose={() => setRestore(undefined)}
          footer={
            <>
              <Button onClick={() => setRestore(undefined)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={!restore.found.records}
                onClick={() =>
                  void attempt(async () => {
                    const done = await act<Restored>("restore", {
                      file: restore.file,
                    });
                    setRestore(undefined);
                    await refresh();
                    say(`${count(done.records, "record")} restored.`);
                  })
                }
              >
                Restore
              </Button>
            </>
          }
        >
          <p>{restore.name}</p>
          <p>
            {restore.found.records
              ? `This brings back ${count(restore.found.records, "record")} in ${count(restore.found.courses, "course")}${restore.found.files ? ` and ${count(restore.found.files, "file")}` : ""}.`
              : "Everything in this backup is here already."}
            {restore.found.kept
              ? ` ${count(restore.found.kept, "record")} here ${restore.found.kept === 1 ? "is" : "are"} newer and stay${restore.found.kept === 1 ? "s" : ""}.`
              : ""}
          </p>
        </Dialog>
      ) : null}
    </main>
  );
}

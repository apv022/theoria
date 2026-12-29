import { useCallback, useEffect, useRef, useState } from "react";
import {
  act,
  explain,
  post,
  put,
  readUrl,
  type Plan,
  type Problem,
} from "../api";
import { anyFile } from "../look";
import { navigate } from "../router";
import { refresh } from "../state";
import { Button, count, Dialog, say } from "./ui";

export function Problems({ list }: { readonly list: readonly Problem[] }) {
  const shown = [...list].sort((a, b) => rank(a) - rank(b)).slice(0, 100);
  return (
    <ul className="problems">
      {shown.map((item, index) => (
        <li key={index} data-severity={item.severity}>
          <strong>{item.message}</strong>
          <span>
            {item.file}
            {item.line ? `, line ${item.line}` : ""}
            {item.object_id ? `, ${item.object_id}` : ""} ·{" "}
            <code>{item.code}</code>
          </span>
        </li>
      ))}
      {list.length > shown.length ? (
        <li>and {list.length - shown.length} more</li>
      ) : null}
    </ul>
  );
}
const rank = (problem: Problem): number =>
  ["error", "warning", "info"].indexOf(problem.severity);

interface Pending {
  readonly name: string;
  readonly file?: string;
  readonly plan?: Plan;
  readonly error?: string;
}

const isPackage = (file: File) =>
  /\.zip$/i.test(file.name) || file.type.includes("zip");

/** Takes course files from a button, a drop anywhere on the window, or a paste, and asks before replacing anything. */
export function useImport() {
  const input = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<readonly File[]>([]);
  const [pending, setPending] = useState<Pending>();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const add = useCallback((files: readonly File[]) => {
    const packages = files.filter(isPackage);
    if (packages.length) setQueue((value) => [...value, ...packages]);
    else if (files.length)
      setPending({
        name: files[0]!.name,
        error:
          "A course is one file that ends in .mcf.zip. To add a folder, use sol do theoria.import --path /full/path.",
      });
  }, []);

  const next = useCallback(() => {
    setPending(undefined);
    setQueue((value) => value.slice(1));
  }, []);

  const install = useCallback(
    async (
      item: Pending,
      how: { readonly update?: boolean; readonly copy?: boolean },
    ) => {
      setBusy(true);
      try {
        const done = await act<{ key: string; did: string; title: string }>(
          "import",
          {
            file: item.file,
            name: item.name,
            ...how,
          },
        );
        await refresh();
        say(
          done.did === "update"
            ? `${done.title} is up to date.`
            : `${done.title} is in your library.`,
          {
            label: "Open",
            onAction: () => navigate(readUrl(done.key)),
          },
        );
        next();
      } catch (reason) {
        setPending({ ...item, error: explain(reason) });
      } finally {
        setBusy(false);
      }
    },
    [next],
  );

  const file = queue[0];
  useEffect(() => {
    if (!file) return;
    let current = true;
    setBusy(true);
    setPending({ name: file.name });
    void (async () => {
      try {
        const { file: sum } = await put<{ file: string }>("/x/file", file);
        const plan = await post<Plan>("/x/plan", {
          file: sum,
          name: file.name,
        });
        if (!current) return;
        const item = { name: file.name, file: sum, plan };
        setPending(item);
        if (plan.valid && plan.readable && plan.does === "add")
          await install(item, {});
      } catch (reason) {
        if (current) setPending({ name: file.name, error: explain(reason) });
      } finally {
        if (current) setBusy(false);
      }
    })();
    return () => {
      current = false;
    };
  }, [file, install]);

  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files");
    const enter = (event: DragEvent) => {
      if (hasFiles(event)) {
        depth++;
        setOver(true);
      }
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const move = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      depth = 0;
      setOver(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      add([...event.dataTransfer!.files]);
    };
    addEventListener("dragenter", enter);
    addEventListener("dragleave", leave);
    addEventListener("dragover", move);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragenter", enter);
      removeEventListener("dragleave", leave);
      removeEventListener("dragover", move);
      removeEventListener("drop", drop);
    };
  }, [add]);

  const element = (
    <>
      <input
        ref={input}
        type="file"
        accept={anyFile ? undefined : ".zip,.mcf.zip,application/zip"}
        multiple
        hidden
        data-testid="import-file"
        onChange={(event) => {
          add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      {over ? (
        <div className="drop-here" aria-hidden="true">
          <strong>Drop the course here</strong>
        </div>
      ) : null}
      {pending ? (
        <ImportDialog
          item={pending}
          busy={busy}
          onClose={next}
          onInstall={install}
        />
      ) : null}
    </>
  );
  return { open: () => input.current?.click(), element };
}

function ImportDialog({
  item,
  busy,
  onClose,
  onInstall,
}: {
  readonly item: Pending;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onInstall: (
    item: Pending,
    how: { readonly update?: boolean; readonly copy?: boolean },
  ) => Promise<void>;
}) {
  const { plan, error } = item;
  if (error)
    return (
      <Dialog
        title="This couldn't be added"
        onClose={onClose}
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <p>
          <strong>{item.name}</strong>
        </p>
        <p role="alert">{error}</p>
      </Dialog>
    );
  if (!plan)
    return (
      <Dialog title="Checking the course" onClose={onClose}>
        <p role="status">{item.name}</p>
        <progress className="ui-progress" aria-label="Checking" />
      </Dialog>
    );
  if (
    plan.diagnostics.some(
      (problem) => problem.code === "MCF_VERSION_UNSUPPORTED",
    )
  )
    return (
      <Dialog
        title="This Theoria can't read it yet"
        onClose={onClose}
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <p role="alert">
          <strong>{item.name}</strong> is written in a version of the course
          format that this Theoria doesn&apos;t know. Update Theoria and try
          again. Nothing was added.
        </p>
      </Dialog>
    );
  if (!plan.valid) {
    const errors = plan.diagnostics.filter(
      (problem) => problem.severity === "error",
    ).length;
    return (
      <Dialog
        wide
        title={
          plan.diagnostics.some((problem) => problem.file === item.name)
            ? "This file can't be opened"
            : "This course has mistakes in it"
        }
        onClose={onClose}
        footer={<Button onClick={onClose}>Close</Button>}
      >
        {plan.diagnostics.some((problem) => problem.file === item.name) ? (
          <p role="alert">
            <strong>{item.name}</strong> isn&apos;t a course file, or it was
            damaged on the way here. Nothing was added. Getting the file again
            may help.
          </p>
        ) : (
          <p role="alert">
            <strong>{item.name}</strong> has {count(errors, "mistake")}, so
            nothing was added. Whoever wrote it can fix{" "}
            {errors === 1 ? "it" : "them"} with this list.
          </p>
        )}
        <Problems list={plan.diagnostics} />
      </Dialog>
    );
  }
  if (!plan.readable)
    return (
      <Dialog
        title="Not something to study"
        onClose={onClose}
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <p>
          <strong>{item.name}</strong> is valid, but {plan.why}.
        </p>
      </Dialog>
    );
  const have = plan.have;
  if (!have)
    return (
      <Dialog title="Adding the course" onClose={onClose}>
        <p role="status">{plan.course?.title}</p>
        <progress className="ui-progress" aria-label="Adding" />
      </Dialog>
    );
  const version = (value: string | undefined) =>
    value ? `version ${value}` : "a version without a number";
  if (plan.does === "same")
    return (
      <Dialog
        title="You already have this one"
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={onClose}>
            OK
          </Button>
        }
      >
        <p>
          <strong>{have.title}</strong> in your library is this very file,{" "}
          {version(have.version)}.
        </p>
      </Dialog>
    );
  return (
    <Dialog
      title={`Update ${have.title}?`}
      onClose={onClose}
      footer={
        <>
          <Button
            busy={busy}
            onClick={() => void onInstall(item, { copy: true })}
          >
            Keep both
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={() => void onInstall(item, { update: true })}
          >
            Update
          </Button>
        </>
      }
    >
      <p>
        You have {version(have.version)}. This file is{" "}
        {version(plan.course?.version)}
        {plan.does === "back" ? ", the one you had before" : ""}.
      </p>
      <p>
        Your progress, bookmarks and notes stay, and you can go back to the old
        version.
        {plan.lost
          ? ` ${count(plan.lost, "answer")} ${plan.lost === 1 ? "belongs" : "belong"} to questions that changed or are gone, and will be hidden.`
          : ""}
      </p>
      {plan.course &&
      have.id === plan.course.id &&
      have.title !== plan.course.title ? (
        <p>
          The new one is called <strong>{plan.course.title}</strong>. If it is a
          different course that uses the same id, keep both.
        </p>
      ) : null}
    </Dialog>
  );
}

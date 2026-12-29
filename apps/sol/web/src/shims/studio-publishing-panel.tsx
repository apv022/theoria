import type { PackageDraft } from "@theoria/package-model";
import { useState } from "react";
import type { EngineResult } from "../../../../../packages/mcf-browser/src/types";
import { act, explain, readUrl, type Course, type Plan } from "../api";
import { Button, count, say } from "../parts/ui";
import { ShareDialog } from "../parts/share";
import { navigate } from "../router";
import { refresh, useApp } from "../state";
import { drafts } from "./local-store";

/** Where the website publishes a package, this app puts it in the library, from where it can be shared with people. */
export function StudioPublishingPanel({
  draft,
  validate,
}: {
  readonly draft: PackageDraft;
  readonly validate: () => Promise<EngineResult>;
  readonly [other: string]: unknown;
}) {
  const { state } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sharing, setSharing] = useState<Course>();
  const id = (draft.normalizedPackage as { readonly id?: string } | undefined)
    ?.id;
  const have = state?.library.find((course) => course.id === id);
  const install = async (how: {
    readonly update?: boolean;
    readonly copy?: boolean;
  }) => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await validate();
      if (result.status !== "ok") {
        setError(
          "The draft has mistakes in it. Fix what the list says, then try again.",
        );
        return;
      }
      await drafts.put(draft);
      const done = await act<
        Plan & { key: string; title: string; did: string }
      >("draft.install", { draft: draft.id, ...how });
      await refresh();
      say(`${done.title} is in your library.`, {
        label: "Open",
        onAction: () => navigate(readUrl(done.key)),
      });
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="studio-form">
      <header>
        <p className="section-label">Use it</p>
        <h2>
          {have ? "Put it in your library again" : "Put it in your library"}
        </h2>
      </header>
      {have ? (
        <>
          <p>
            <strong>{have.title}</strong> is there already, version{" "}
            {have.version || "without a number"}
            {have.shared
              ? `, and offered to ${count(have.shared, "person", "people")}`
              : ""}
            . Updating keeps your progress, and you can go back a version.
          </p>
          <div className="ui-actions">
            <Button
              variant="primary"
              busy={busy}
              onClick={() => void install({ update: true })}
            >
              Update it
            </Button>
            <Button busy={busy} onClick={() => void install({ copy: true })}>
              Add as a second course
            </Button>
            <Button icon="share" onClick={() => setSharing(have)}>
              Share
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            Then you can study it like any other course and share it with people
            you choose. This draft stays here, so you can go on working on it.
          </p>
          <div className="ui-actions">
            <Button
              variant="primary"
              busy={busy}
              onClick={() => void install({})}
            >
              Add to library
            </Button>
          </div>
        </>
      )}
      {error ? <p role="alert">{error}</p> : null}
      <p className="ui-hint">
        To give it to somebody without Sol, use Export source and send them the
        file.
      </p>
      {sharing ? (
        <ShareDialog course={sharing} onClose={() => setSharing(undefined)} />
      ) : null}
    </section>
  );
}

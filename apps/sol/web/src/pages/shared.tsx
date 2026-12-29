import { useState } from "react";
import { act, explain, readUrl, type Share } from "../api";
import { navigate } from "../router";
import Link from "../shims/next-link";
import { refresh, useApp } from "../state";
import {
  attempt,
  Button,
  complain,
  count,
  Dialog,
  Empty,
  PageHead,
  say,
  size,
} from "../parts/ui";

export function Shared() {
  const { state } = useApp();
  const [busy, setBusy] = useState<string>();
  const [asking, setAsking] = useState<Share>();
  if (!state) return <main className="page" aria-busy="true" />;
  const incoming = state.shares.filter((share) => share.direction === "in");
  const mine = new Map<string, Share[]>();
  for (const share of state.shares)
    if (share.direction === "out")
      mine.set(share.key, [...(mine.get(share.key) ?? []), share]);
  const take = async (
    share: Share,
    how: { readonly update?: boolean; readonly copy?: boolean } = {},
  ) => {
    setBusy(share.person + share.key);
    try {
      const done = await act<{ key: string; title: string }>("take", {
        person: share.person,
        course: share.key,
        ...how,
      });
      await refresh();
      setAsking(undefined);
      say(`${done.title} is in your library.`, {
        label: "Open",
        onAction: () => navigate(readUrl(done.key)),
      });
    } catch (reason) {
      if (explain(reason).includes("already in your library")) setAsking(share);
      else complain(reason);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <main className="page">
      <PageHead title="Shared" />
      <section aria-labelledby="with-you">
        <h2 id="with-you">Shared with you</h2>
        {incoming.length ? (
          <ul className="ui-list" data-variant="grouped">
            {incoming.map((share) => (
              <li key={share.person + share.key} data-testid="received">
                <div className="ui-row">
                  <div className="ui-row-main">
                    <span className="ui-row-title">{share.title}</span>
                    <span className="ui-row-meta">
                      From {share.name}. {count(share.lessons, "lesson")}
                      {share.version ? `, version ${share.version}` : ""},{" "}
                      {size(share.size)}
                    </span>
                    {share.description ? (
                      <span className="ui-row-meta">{share.description}</span>
                    ) : null}
                  </div>
                  <div className="ui-row-actions">
                    {share.state === "have" ? (
                      <span className="ui-badge">In your library</span>
                    ) : (
                      <Button
                        variant="primary"
                        busy={busy === share.person + share.key}
                        onClick={() =>
                          share.state === "update"
                            ? setAsking(share)
                            : void take(share)
                        }
                      >
                        {share.state === "update" ? "Update" : "Add"}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="Nothing yet">
            When a contact in Sol shares a course with you, it waits here until
            you add it.
          </Empty>
        )}
      </section>
      <section aria-labelledby="by-you">
        <h2 id="by-you">Shared by you</h2>
        {mine.size ? (
          <ul className="ui-list" data-variant="grouped">
            {[...mine].map(([key, list]) => (
              <li key={key}>
                <div className="ui-row">
                  <div className="ui-row-main">
                    <Link
                      className="ui-row-title"
                      href={`/course/${encodeURIComponent(key)}`}
                    >
                      {list[0]!.title}
                    </Link>
                    <span className="ui-row-meta">
                      With {list.map((share) => share.name).join(", ")}
                    </span>
                  </div>
                  <div className="ui-row-actions">
                    <Button
                      onClick={() =>
                        void attempt(async () => {
                          await act("unshare", { course: key });
                          await refresh();
                          say(`${list[0]!.title} is no longer shared.`);
                        })
                      }
                    >
                      Stop sharing
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ui-muted">
            Nothing. Open a course and choose Share to let a contact have it.
            Your answers and notes are never shared.
          </p>
        )}
      </section>
      {asking ? (
        <Dialog
          title={`Update ${asking.title}?`}
          onClose={() => setAsking(undefined)}
          footer={
            <>
              <Button
                busy={Boolean(busy)}
                onClick={() => void take(asking, { copy: true })}
              >
                Keep both
              </Button>
              <Button
                variant="primary"
                busy={Boolean(busy)}
                onClick={() => void take(asking, { update: true })}
              >
                Update
              </Button>
            </>
          }
        >
          <p>
            You have a course with the same id. Updating puts {asking.name}
            &apos;s version {asking.version ? `(${asking.version}) ` : ""}in its
            place. Your progress stays, and you can go back.
          </p>
        </Dialog>
      ) : null}
    </main>
  );
}

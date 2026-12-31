"use client";
import { useAuth } from "../../components/auth-provider";
import { useEffect, useState } from "react";
import type {
  PublishedPackage,
  RepositorySubject,
} from "@theoria/platform-client";
import { LinkButton, Notice, Status } from "@theoria/ui";
import { RepositoryPackageCard } from "../../components/repository-package-card";

export default function HomePage() {
  const { platform } = useAuth();
  const [catalog, setCatalog] = useState<{
    recent: readonly PublishedPackage[];
    subjects: readonly RepositorySubject[];
    unavailable: boolean;
  }>();
  useEffect(() => {
    let live = true;
    Promise.all([
      platform.repository.listRecent(6),
      platform.repository.listSubjects(8),
    ]).then(
      ([recent, subjects]) => {
        if (live) setCatalog({ recent, subjects, unavailable: false });
      },
      () => {
        if (live) setCatalog({ recent: [], subjects: [], unavailable: true });
      },
    );
    return () => {
      live = false;
    };
  }, [platform]);
  const { recent, subjects, unavailable } = catalog ?? {
    recent: [],
    subjects: [],
    unavailable: false,
  };
  return (
    <div className="page-wrap platform-dashboard">
      <header className="dashboard-intro">
        <div>
          <p className="section-label">Theoria</p>
          <h1>Discover, learn, and create portable courses.</h1>
          <p>
            Open a course file in your library or browse the public collection.
            Your work stays on this device until you choose to sync.
          </p>
        </div>
        <form action="/explore" role="search" className="dashboard-search">
          <label className="field">
            <span>Search public courses</span>
            <input
              type="search"
              name="q"
              maxLength={160}
              placeholder="Title, subject, keyword, or creator"
            />
          </label>
          <button className="button">Search</button>
        </form>
      </header>

      <nav className="dashboard-actions" aria-label="Quick actions">
        <LinkButton href="/explore">Explore courses</LinkButton>
        <LinkButton href="/library" secondary>
          Open Library
        </LinkButton>
        <LinkButton href="/studio" secondary>
          Create a course
        </LinkButton>
        <Status tone="positive">Local-first · account optional</Status>
      </nav>

      <section className="dashboard-section home-repository">
        <header className="dashboard-section-heading">
          <div>
            <p className="section-label">Public repository</p>
            <h2>Recently published</h2>
          </div>
          <LinkButton href="/explore" secondary>
            View all
          </LinkButton>
        </header>
        {!catalog ? (
          <p role="status">Checking for new courses…</p>
        ) : unavailable ? (
          <Notice title="Repository unavailable">
            Public courses could not be loaded. Work saved in this browser
            remains available through Library and Creation Studio.
          </Notice>
        ) : recent.length ? (
          <div className="repository-grid">
            {recent.map((packageValue) => (
              <RepositoryPackageCard
                key={packageValue.id}
                packageValue={packageValue}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state compact-empty">
            <h3>No public courses yet.</h3>
            <p>
              Private and unlisted releases are intentionally not presented as
              public catalog activity.
            </p>
            <LinkButton href="/studio">Create a course</LinkButton>
          </div>
        )}
        {subjects.length ? (
          <nav className="subject-collections" aria-label="Browse by subject">
            <strong>Browse subjects</strong>
            {subjects.map((subject) => (
              <LinkButton
                key={subject.value}
                href={`/explore?subject=${encodeURIComponent(subject.value)}`}
                secondary
              >
                {subject.value} <span>{subject.packageCount}</span>
              </LinkButton>
            ))}
          </nav>
        ) : null}
      </section>
    </div>
  );
}

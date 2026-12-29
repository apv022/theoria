# Offline behavior

The production application registers `/sw.js?v=<build>`. Each build has its own cache with the pages that
hold nothing about anyone (home, Explore, library, Studio, and one empty page each for reader, draft
and preview), fetched without cookies, and the scripts, styles and fonts they name. Courses, drafts,
answers and progress live in IndexedDB.

So after one visit everything stored in this browser opens without a network, also lessons and drafts
that were never opened before. Returning online doesn't replace or clear local records. A page that
takes longer than six seconds is replaced by the stored one.

`/api/`, `/auth/`, pages of the repository and of accounts are never stored. Remote images, audio,
video and links are not promised offline; the reader says where a course uses them.

When a new build is there, it takes over by itself if one tab is open. With more tabs, the page asks.
The old cache is deleted when the new worker takes over. A rollback works the same way.

Service workers are disabled in development to avoid stale development bundles. Offline
verification therefore uses a production build and server.

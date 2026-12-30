# Theoria for Sol

Theoria as an app in your own [Sol](https://github.com/apv022/sol): a library of courses in the Modular Curriculum
Format, a reader with study mode, a studio to write courses, and sharing with the people you know in Sol. No account, no
server of ours, no network needed. A Go program (this folder, on [mcf-go](https://github.com/apv022/mcf-go)) serves a page
built from the website's own reader and studio. It reads MCF 1.1 and the release candidate 1.2-rc.1, figures included.

## Install, update, go back

```sh
# From a signed release. The release's notes hold this line for each computer. Check the publisher id some other way.
sol app bootstrap theoria apv022/theoria PUBLISHER SHA256
sol update --apps --check          # is there something newer?
sol update --apps                  # get it
sol do sol.apps.rollback --id theoria   # back to the version before; it is then left alone until a newer release
sol app remove theoria             # courses and records stay in Sol's data and are back after installing again

# From this repository
pnpm install --frozen-lockfile
apps/sol/build.sh 0.1.0            # or: build.sh 0.1.0 linux/arm64
sol app install apps/sol/build/theoria-linux-amd64    # the same line updates it; build an older version to go back
```

A new version reads what an older one wrote. Records it doesn't know are skipped, counted under Settings, and never
deleted, so going back is safe as long as a release doesn't say otherwise. Before a release that changes stored data, save
a backup (Settings, or `sol do theoria.backup --path /full/path.zip`).

## On a phone

Sol on Android runs no programs of other apps, so Theoria runs on one of your computers (your Anchor or any Linux or Mac
with Sol) and the phone opens its page over Sol: **Apps**, then Theoria, then **Add to home screen**. It needs that
computer to be reachable. Without it, the open page keeps answers and sends them later, but no other course opens. There
is no APK.

## In a terminal

Everything the page does is an action: `sol do --help theoria`.

```sh
sol do theoria.import --path /full/path/course.mcf.zip          # --update or --copy when it is there already
sol do theoria.show --course KEY --lesson LESSON --json
sol do theoria.answer --course KEY --lesson L --activity A --question Q --response b
sol do theoria.submit --course KEY --lesson L --activity A
sol do theoria.share --course KEY --people Bob                  # Bob: sol do theoria.take --from Ada --course KEY
sol do theoria.draft.write --args '{"draft":"ID","file":"lesson.mcf","text":"---\n..."}'
```

Use `--args` (or `--text='...'`) for text that starts with a dash.

## What is stored where

| What                                                        | Where                                                            | Who can read it     |
| ----------------------------------------------------------- | ---------------------------------------------------------------- | ------------------- |
| Which courses you have                                      | feed `library`, packages as Sol blobs, byte for byte as imported | your devices        |
| Answers, scores, notes, bookmarks, reviews, handed-in files | feed `learning`, files as blobs                                  | your devices        |
| Drafts                                                      | working copy in the app's folder, checkpoints in feed `drafts`   | your devices        |
| A course you share                                          | feed `shared.<person>`, one per person                           | you and that person |

Answers are stored without verdicts. Whether they are right follows from the course, so a corrected answer key corrects
old answers. Sharing gives the package file and its description, never records; a later version goes out only when you
share again.

## Tests

```sh
cd apps/sol && go vet ./... && go test -race ./...
# In a real Sol on this machine, with throwaway folders. Needs `sol` and Chromium.
export SOL_BIN=/path/to/sol CHROME=/path/to/chromium
node apps/sol/test/study.mjs     # COURSES=/folder/with/*.mcf.zip OLDER=/folder/with/earlier/versions
node apps/sol/test/people.mjs    # three people, four devices
node apps/sol/test/phone.mjs     # Android's screen, system bars, back button, files, as far as a desktop browser shows it
SOLPUBLISH=/path/to/solpublish node apps/sol/test/update.mjs   # needs openssl; builds packages first
COURSES=/folder node --import tsx apps/sol/test/rules.mjs      # page and program judge alike
OLD_BUNDLE=/an/earlier/build COURSES=/folder node apps/sol/test/older.mjs   # its records in this build
COURSES=/folder node apps/sol/test/walk.mjs                    # every lesson, two sizes, two themes
node apps/sol/test/play.mjs course.mcf.zip                     # one to click around in, until Ctrl-C
```

`ONLY=words` runs some steps, `KEEP=1` keeps the folders, `SHOTS=/folder` says where pictures go.

## A release (the owner)

Once:

1. On a machine you trust: `sol channel new theoria --out /safe/place/theoria.key`. It prints the publisher id. Keep the
   key file and a copy of it offline. Who has it can publish updates; without it nobody who installed Theoria gets another
   update from you.
2. On GitHub, in this repository: the variable `THEORIA_PUBLISHER` (the id), and an environment `sol-release` that only
   deploys from `master` and asks you first, with the secret `THEORIA_CHANNEL_KEY_B64` (`base64 -w0 theoria.key`).
3. Put the publisher id somewhere that isn't GitHub too, so people can compare.

Every time: merge to `master`, then **Actions → Release Theoria for Sol → Run workflow** with the new version. Tick
_first_ for the very first one. Tick _same data_ when nothing changed in how records are stored; your phone may then ask for
the update. Releases of this repository are the Sol app's: Sol reads the one marked Latest, so don't publish others there.

By hand, without GitHub's runners: `apps/sol/release.sh` (stage, sign, verify), then upload the four `.tar` files and
`sol-channel.bin` to the release `vVERSION`. The same source gives the same packages, so anyone can check them.

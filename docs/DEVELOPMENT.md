# Development

How the repository is built, tested, verified and released. Contributions are not being taken yet; this is the working manual for the maintainer and the agents that work on the code.

## Toolchain

| Need | Version | Notes |
|---|---|---|
| Node | 22.12+ (developed on 24) | `npm` scripts, Vite, `tsx --test` |
| Rust | stable (1.85+) | Tauri 2 shell; `cargo` fetches `tiny_http` for the agent bridge |
| Xcode Command Line Tools + Swift | current | Builds the Vision OCR sidecar (`scripts/build-vision.mjs`); macOS only |
| Google Chrome | any recent | Optional: headless verification harness |

```sh
npm install
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server for the browser build at `http://127.0.0.1:1420` |
| `npm run desktop` | `tauri dev` — the debug app with HMR; Rust changes rebuild and relaunch |
| `npm run build` | Builds the library runtime, type-checks, then `vite build` → `dist/` |
| `npm test` | `tsx --test tests/*.test.ts` (node:test; 169 suites at v0.1.5) |
| `npm run desktop:build` | `tauri build --bundles app` → `src-tauri/target/release/bundle/macos/Aphrodite.app` |
| `./script/build_and_run.sh [--verify]` | Release build, quits the running instance, relaunches; Codex's Run button uses it |
| `cargo check --manifest-path src-tauri/Cargo.toml` | Type-check the Rust crate |

## Layout

```
src/main.ts            render loop, action dispatcher (data-action → case), Space wiring, modes, agent gate
src/editor/            dock.ts · command-palette.ts · space.ts (camera/frames math) · pointer-editor.ts · dev-panel.ts
src/agent/             authority.ts · proposals.ts · bridge.ts (channel parser) · run.ts (receipts)
src/design/            studio.ts (brand kit) · catalog-view.ts · menu-select.ts · icon.ts
src/workspace/         home.ts · library.ts · vault.ts · onboarding.ts
src/vendor/            coverage.ts (single source of truth for adapters) · runtime.tsx · mui/ astryx/ seed/ shadcn/
src/model.ts           Project/Page/Block types, parseProject validation, initialProject
src/export.ts          exportBundle: DESIGN.md · PROMPT.md · tokens.json · SCENE.json · HTML · assets/uploads
src-tauri/src/         main.rs · workspace.rs (disk library) · vault.rs · reference.rs (Vision OCR) · agent.rs (loopback bridge)
site/                  landing page; script.js pins the download VERSION
tests/                 one file per module; fixtures build projects with initialProject()
docs/                  contracts, release notes, roadmap checkpoints, validation evidence
```

Conventions that the tests enforce: every lucide icon referenced by `icon('name')` must be exported from `src/icons.ts` and nothing else; editor chrome strings in `main.ts` go through `ui(en, ko)` or `control()`; projects are validated by `parseProject` on every load and save.

## Verifying changes

**Unit tests** cover the model, export, palette, Space math, agent permissions, proposals, onboarding, the agent-channel parser and the custom menus:

```sh
npx tsc --noEmit && npm test
```

**Headless UI verification** drives the browser build with Chrome DevTools Protocol. This is the fastest way to check a flow end to end without touching the desktop:

```sh
npm run build
npx vite preview --port 4173 --strictPort --host 127.0.0.1 &
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/aphrodite-chrome --no-first-run about:blank &
# then a small Node script: fetch http://127.0.0.1:9333/json, open the WebSocket, Runtime.evaluate / Input.dispatch*
```

`#app[data-*]` attributes (`mode`, `page`, `frame`, `camera`, `selected-kind`, `saved`, `onboarding`, `tour`…) are the assertions; `window.aphroditeAgent.run(kind, payload)` exercises the agent executor. Fresh state: `localStorage.clear()` and set `aphrodite-onboarding-v1` to skip the welcome sheet.

**Free pages and the network.** A free page reaches nothing outside its frame because of the frame's sandbox and policy and, on the desktop, three WebKit settings the app puts in every webview: peer connections, preconnect, and the media devices, since wry grants every request for the camera or the microphone (`src-tauri/src/page_wall.rs`, checked by `npm run verify:wall` in an off-screen WKWebView). The browser build has no such settings, so a page there can still reach out over WebRTC and preconnect: it is for development and checks only, and `npm run verify:pages` measures this as a named known limit. Where the desktop cannot confirm all three, no free page is put in any frame: the board and Preview show a placeholder and a render is refused (`?page-wall=off` shows that look in the browser build).

**Sending a page or a board.** A page exported as one HTML file opens in someone else's browser, where no wall is: by default it goes without its scripts, its handlers and every link that would reach out, read tag by tag (`src/page-export.ts`), under a policy that runs nothing; with its scripts it is the page as stored. A board goes as a board file (`src/board-file.ts`; its extension, MIME type and macOS type are named once, in `src-tauri/board-file.json`), without the change history unless the person includes it in the export dialog (the handoff zip follows the same choice), and is read as someone else's: names off a list, sizes held before and while it unpacks, every page, file and change checked, a choice in it marked as the other copy's, always a new board and always a draft. `aphrodite://open?board=<id>&page=<id>` opens a board and shows a page on its own and edits nothing; macOS hands both to `src-tauri/src/opened.rs`. `npm run verify:pages` sends and opens both in the browser build.

**The choice, the kinds and an older app.** A board holds at most one standing choice and up to 20 earlier ones, with the pages as they were beside them (`src/choice/choice.ts`), at most 4 million characters a board. They give way before a person's work does: on a board past 20 MB, and across the library past 40 MB, the oldest earlier ones first (`src/workspace/library.ts`). Only a save by the person's own hand makes them give way, and says on which board; `saveLibrary` in `src/main.ts` is told whose save it is, and one that does not say lets nothing go. An Aphrodite from before choices opens such a board and reads no approval in it, but the first save it makes drops the choices, the kept pages and the note that the board was once approved, and it changes a board kept as a record as if it were any other. Nothing here can stop it, so do not edit one board with Preview and an older stable app by turns.

**Native checks** — screenshots with `screencapture -R`, clicks with `cliclick` — only when nobody is using the Mac: check `ioreg -c IOHIDSystem` idle time and the frontmost app before every step.

## Release

0. Write `docs/RELEASE-NOTES-<tag>.md` with **What's new before Download** (v0.2.2 confirmed this works: the card opened with three real sentences instead of a DMG filename). The update card summarises the notes, and the summariser that reads them is the one already installed — an older one, without whatever you just fixed. Put the news first and the oldest summariser still opens with news instead of a file name.
1. Bump the version in **four** places: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (the `aphrodite-mela` entry), `src-tauri/tauri.conf.json`. The status bar reads it from `package.json` at build time. Miss one and the app and the bundle disagree.
   **`site/script.js` is not one of them.** Its `VERSION` is a *floor*: the last release that is actually published, so the download button works when GitHub's API is rate-limited. `latestRelease()` refuses to go below the floor — that is what stops a stale "latest" downgrading the button — so a floor set to a release still in draft pins the live page to a 404 for the whole notarization window. It happened on v0.2.1, v0.2.2 and v0.2.3. Bump it in step 5, after publishing, and run `node scripts/verify-download.mjs` to check the button resolves.
2. Write `docs/RELEASE-NOTES-v<version>.md` — CI reads this file into the GitHub release body **and** into `latest.json`, which is what the update card shows as "what changed", so it is not optional decoration. Both READMEs link to the releases page rather than a pinned file, so nothing else needs touching and add a checkpoint to `docs/BETA-ROADMAP.md`.
3. Commit, tag `v<version>`, push both. `.github/workflows/release.yml` builds Apple Silicon and Intel, signs with the Developer ID, notarizes and staples the app and the DMG, and attaches both DMGs to a **draft** release.
4. Publish, then raise the landing floor to the version you just published and run `node scripts/verify-download.mjs`. Only now does the download button point at the new build; before this it correctly points at the previous one.
   `gh release edit v<version> --draft=false --latest --title "Aphrodite v<version>" --notes-file docs/RELEASE-NOTES-v<version>.md`.
5. Verify from a quarantined download: `xattr -w com.apple.quarantine …`, `spctl -a -t open --context context:primary-signature -v`, `xcrun stapler validate`, mount and read `CFBundleShortVersionString`.

Standalone Cargo builds require both bundled executables. From the repository root, prepare them before running tests or checks in `src-tauri`.

```sh
node scripts/build-vision.mjs
node scripts/build-mcp.mjs
```

For a cross-build, set `TAURI_ENV_TARGET_TRIPLE` to the Cargo target for both commands. CI exercises that target’s MCP executable in the stdio transcript, then builds Vision before the app crate. Tauri’s bundle hook reuses the native Cargo build cache.

The app updates itself. `tauri-plugin-updater` reads `latest.json` from the newest GitHub release; CI writes and signs that file (`includeUpdaterJson: true`) with `TAURI_SIGNING_PRIVATE_KEY`, a minisign key made by `tauri signer generate`. The public half lives in `tauri.conf.json`; the private half is a repository secret and a copy sits in `~/.aphrodite-updater/` on the owner's Mac. **Lose the private key and no shipped app can ever update itself again** — a new key means everyone reinstalls by hand. Releases must keep bundling `app` as well as `dmg`, because the updater downloads the `.app.tar.gz`, not the disk image. A version published before the updater existed cannot update itself: v0.1.5 users install v0.2.0 from the DMG once, and updates are automatic from there.

Signing secrets are stored once with `scripts/apple-signing-secrets.sh` (Developer ID `.p12` filtered to the one identity, team ID, notarization Apple ID + app-specific password); the workflow keeps signed and unsigned paths as separate steps because empty secrets are still defined env vars. The Vision and MCP helpers are Tauri sidecars (`bundle.externalBin`) so both get the hardened runtime notarization requires. The DMG background lives in `src-tauri/dmg/` as a 1x + 2x TIFF.

## Building and releasing a preview

From the repository root, choose one architecture and the preview version. The target defaults to the current Node architecture.

```sh
node scripts/build-preview.mjs --version 0.3.0-preview.1 --target aarch64-apple-darwin
```

The command writes a small configuration override and runs Tauri’s existing Vision, MCP and frontend build hook. The output for this target is `src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Aphrodite Preview.app`. The local command passes `--no-sign` and disables updater-artifact generation. For a distribution build, use `--config-only` to write the release override, then pass `--config src-tauri/target/preview.conf.json`, the target and the release signing settings to Tauri as in CI.

The preview version comes from the flag or the tag. Tauri uses the full version for its package information and updater. For `0.3.0-preview.1`, Finder reads the numeric short version `0.3.0` and build number `1` from the same input. Its hook passes that version to Vite and to the compiled MCP executable. Cargo’s package version and lock entry continue to describe the underlying stable crate. The source adapter reads the running app’s version from an explicitly selected endpoint and falls back to the build version or package.json when offline.

1. Once, set up a published, mutable GitHub **prerelease** at the fixed tag `preview-channel`. Its only asset is `preview.json`. Remove any legacy `latest.json` before using this channel. Its fixed tag does not match the build trigger.
2. Replace the download-page placeholder in the tag’s release notes and commit the final link. After owner approval, use a version tag such as `v0.3.0-preview.1`. Release macOS build creates a draft prerelease under GitHub Releases. The two architecture jobs attach their disk images, updater archives and signatures. The download page uses the versioned disk-image filenames.
3. Check both builds and the draft’s prerelease flag, version, notes and six assets. Verify the stapled DMGs and the bundle identity, board association, URL scheme and bundled MCP on the two Macs. For the clean-account check after publication use `zsh scripts/clean-install-check.sh 0.3.0-preview.1 studio.aphrodite.mela.preview`.
4. Publish the reviewed draft as a prerelease from a maintainer account. Its published event advances `releases/download/preview-channel/preview.json` after verifying each updater archive against its signature and the configured public key. Preview tags require Apple and updater signing credentials. Older published events cannot move the channel backwards. To retry a failed promotion after correcting the channel or assets, rerun its failed Actions job. If a preview release or the fixed `preview-channel` release is ever published or edited without the prerelease flag, the workflow sets the flag back and fails that run; afterwards read `gh api repos/<owner>/<repo>/releases/latest` and check that it names the last stable release.
5. Check both platform URLs in that index against the versioned release, and check that `releases/latest/download/latest.json` still serves the published full release. Preview uses the stable index only to announce a separate stable download when one supersedes the preview. A normal stable tag uses the existing stable release procedure above.

## Working with agents on this repo

In `tauri dev` a saved JS module reloads the webview (nothing calls `import.meta.hot`, so Vite falls back to a full reload), and everything the agent channel keeps in memory goes with it: the write lease, the connected banner's change count and any standing connect request. Connected mode itself survives — it is remembered on disk in `localStorage` (`aphrodite-connect-until`, 12 hours) and read back as the module loads. A release build has no HMR, so this is dev-only friction.

Workers run in git worktrees under `lab/wt-*` (git-ignored `lab/`), each with a `WORKER_BRIEF.md`, on `grok/*` branches; their diffs are reviewed rule by rule before merging. The orchestrator owns `src/main.ts` and `src/style.css`; workers get module-scoped briefs with tests. Anything a computer-use agent can rely on in the UI is written down in [COMPUTER-USE.md](COMPUTER-USE.md) and changes there are part of the feature, not an afterthought.

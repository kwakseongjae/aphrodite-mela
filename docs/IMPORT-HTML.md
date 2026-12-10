# Bringing HTML onto a board

HTML can come onto the open board as free pages, or a project folder can become a board of its own. The engine can read the selection and show what would come in before the person commits it. An OS open event supplies an input. The person's press records the change. The project picker screen and Finder's HTML association come later.

The editor’s existing loose-file import carries the supplied HTML. For a project with sibling files, choose or drop the folder in the native open panel and confirm the selection. A folder delivered to the app by the OS goes through the same held-directory grant. Native drops onto the webview stay disabled.

## Looking before bringing files in

The shell calls `pickProjectHtml('files' | 'folder' | 'tree', dispatch)`. Cancel returns `null`. A file selection may include several files. The one "폴더" row calls `pickFolderHtml(dispatch)`: it picks a folder one level deep and, when no inner folder holds pages, describes the same grant again as one folder. The shell can also call `describeHtmlChoice(choice, tree)` on a choice from `takeGrantedHtml`. The latter reads the OS handover queue. Describing a choice keeps its original deadline.

For **a project dropped on the window**, call `describeHtmlDrop(event.dataTransfer)` synchronously in the trusted drop handler. A non-file drag returns `null`. Pass a returned selection to `planHtmlImport`. If a directory is identified, the plan has zero boards and a `folder_picker_required` issue. The screen can say “폴더는 넣기 단추로 골라 주세요.” A file-only or unidentified project drop yields `project_picker_required`. Use the person’s next press to open the files, folder or tree picker. The fallback covers the entire drop, including mixed files and folders. This handler reads no dropped bytes, requests no native grant and never infers a directory from a `File` name. The independent loose-HTML operation already accepts one or several explicitly supplied `File` objects.

`planHtmlImport(selection, 'current' | 'new', target, options)` returns a description the screen can draw. `options.via` (`pick`, `drop` or `open`) and `options.at` (an ISO time) are written into each landed page's `importOrigin`. It also accepts a loose `File` or array of files. Each board has a destination, id, name and base revision. Each page lists its source folder and filename, title, resulting name, original bytes, frame width, and sibling names, distinct content count and bytes. Each board totals the distinct contents across its pages. For each `boards[].pages[]` entry the screen can render the following fields.

| Field | Meaning |
| --- | --- |
| `folder`, `file` | Source project and document owning this row, including URLs found in its inspected stylesheets. |
| `bytes` | Original HTML document size. |
| `files.count`, `files.bytes`, `files.names` | Count and sum of original sibling contents by distinct hash on this page, with the names that supplied them. Repeated references to the same bytes count once. |
| `networkReferences[]` | One row per network reference identified in the inspected HTML and CSS, including repeats. Each has its URL spelling in the parsed source and a `kind` of `script`, `stylesheet`, `font` or `other`. Relative references under a network base retain their relative spelling. |
| `remote`, `network` | Total occurrences and the existing `script`, `style`, `font`, `other` counts. |

The engine reads local source without fetching remote content or executing scripts. Runtime-generated requests cannot be inventoried in this preview.

The plan lists refused documents, unused siblings, references left external and their reason codes. For retained top-level file issues, `issues[].name` identifies the file, `code` gives the reason (`not_html` or `unreferenced`), and `fileKind` gives its lowercase extension, such as `jsx`, `tsx`, `pdf` or `woff2`. Use `other` for a name without an alphanumeric extension. A used sibling disappears from the unused-file list. A font over the frame's inline allowance is carried with a `font_frame_limit` issue. `limits` lists the ceilings reached. `omittedByCode` counts issues beyond the named sample and documents past the 128-name ceiling. Preview holds verified sibling bytes in the grant's memory. It writes no board, media file, receipt or history.

In tree mode the selected folder contributes its own documents, followed by each immediate folder in name order. Each child shares the selection’s five-minute deadline and 128 MiB read budget. Each child can publish 100 MiB of media. Switching destinations or planning again after a failed run reuses previews of the same names and sizes. Deeper directories have a `depth_limit` issue for document discovery. A page can bring assets anywhere inside the folder the person picked. For example, both `Alpha/index.html` and `Beta/index.html` can use `../shared/site.css` and the picture it names. The selection reads the shared name and size once. Each board lists those files and its project accounts for the picture’s bytes on publication. A reference or symlink that leaves the picked root is reported as `outside`. Hidden components and file-size ceilings also apply to shared assets. A folder past the scan limit has a `folder_limit` issue. Other folders get their own scan. An empty folder makes no board. A selection with more than 200 immediate sub-projects containing HTML returns `project_limit` and offers zero boards, including the root. Select a smaller set to continue. A multi-file selection has the same limit on distinct parent directories.

A folder or tree selection retains one directory descriptor for its five-minute lifetime. Discovery opens one child at a time and records its device and inode. Preview reopens that child from the held root and checks its identity. A replaced child yields a reference or document issue. After planning, apply uses the captured page and media bytes even if the source moves. A multi-file selection retains zero descriptors between reads. Each read reopens the parent and verifies its device and inode before resolving names beneath it. For a picked document, the reader also checks the device, inode and size of the opened file. A missing or replaced parent or picked document, or a picked document whose size changed, yields a `changed` issue.

A new board takes its folder's trimmed name, clipped to 100 UTF-16 units. A clash in the library gets ` (2)`, then ` (3)`, including room for the suffix. The first imported page takes the starter's place. A new project board can therefore take 30 documents. On an existing board the starter still takes its ordinary place. For a native multi-file selection, new boards group the chosen files by parent. A loose file has only its own name to use for a new board.

When a group would overflow, `splits` gives the first batch size and the remaining count. The board list shows each proposed batch of examined documents in filename order. On the current board the first batch fills the available places, then new boards take the remainder. The engine keeps that ability, but the screen does not ask for it: when what a plan brings does not all fit on the board in view, the sheet plans for new boards only and says why the board in view cannot be chosen. Unexamined names beyond the 128-document ceiling contribute to the remaining count and are identified by `document_limit` in the omitted counts. To inspect those documents, select them separately.

## Carrying out the plan

Pass the original plan object to `applyHtmlPlan(plan, dispatch, target, options)` on the person's press. A split waits for `acceptSplit: true`. The initial `split_required` result leaves the plan available. An accepted run consumes it. `onProgress` receives `board`, then `page` as each page's files are ready, then `finished` after the board lands. An `AbortSignal` stops between boards. `boardIds` limits the run to those planned boards (the folders a person kept checked); the others come back `cancelled`. `names` maps a new board's id to the name the person typed, trimmed and clipped to 100 units; a name a kept board already has stops that board with `name_changed`, so the screen checks it before the press. Outcomes give board names and ids, landed page names and ids, unmade filenames and codes including `made`, `cancelled`, `not_started`, `stale_revision`, `name_changed` and `expired_grant`.

The target supplies the live library, storage budget, workspace id and current-board commit used by the editor. Its `saveNew(update, dispatch, row)` calls the supplied update with the latest library at installation. It installs that whole update atomically and can acknowledge it asynchronously. It must reject a failed installation. For each new board the engine records its pages with their author's ledger change and base revision, then inserts the finished board once. Removing its library entry takes the whole board back. On the current board it rechecks the revision inside the ordinary commit after pending typing, and one undo takes back the pages. A changed workspace, new name collision, failed save or expired grant stops the run. Earlier completed boards stay whole.

The person accepts the exact snapshot that was previewed. Staging and publishing the required media happens during execution, before installing that board. A failed file write prevents the board landing. Bytes already published by content hash can remain if a later file or the library write fails. Other boards and redo may already use them.

Each landed page carries `importOrigin`: `file` (its filename), `folder` (the picked folder's name, left out for loose files), `via`, `at` and `files` (the sibling names it used). Names are relative; no path from the person's disk is kept. It is written only by this run: an agent's page that carries it is refused, and no change or read an agent receives carries it. A board file whose `importOrigin` this version cannot read, or that names a drive, a home folder, a root or a direction-turning character, opens without it.

The command table names the preview `read.import-plan`. The shell retains the person's grant and the original plan object. There is currently no grant handoff to an agent transport. The table therefore exposes no agent picker, path field or apply tool. The person's current-board commit uses `edit.import-html`, and creation has the outside-library grade of `outside.project-new`.

## Why native drops stay off

The offline harness feeds a file drop and a directory drop into the locked Tauri window-event handler using a mock window, temporary fixtures and the app's real grant clock check. Run `node scripts/measure-import-drop.mjs` after preparing the desktop sidecars. Its temporary Tauri source copy exposes the handler for the probe. The handler body and the installed crate stay as shipped.

| Input | Before drop (including after the panel grant) | After drop | At five-minute grant expiry |
| --- | --- | --- | --- |
| One HTML file | None of the fixture paths | That file | That file |
| A folder | None of the fixture paths | Folder, both immediate files, nested file | Same four paths |

The enclosing parent remained outside the scope in both cases. Separate grant tests keep the selected folder, its file and its parent outside the scope throughout the panel and OS-handover paths.

Tauri Runtime Wry 2.11.4 routes this window's drop to a window event. Tauri 2.11.5 allows the file or recursively allows the directory in the process-wide asset protocol scope before it emits the notification. Its separate child-webview handler grants a nonrecursive directory allowance. Neither allowance expires with the import grant. [Runtime routing](https://github.com/tauri-apps/tauri/blob/ca90b46b2e2cbbc981dae1b809f4af4343fe0558/crates/tauri-runtime-wry/src/lib.rs#L4862-L4895), [window handler](https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/manager/window.rs#L232-L253), [webview handler](https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/manager/webview.rs#L721-L739), [scope forwarding](https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/scope/mod.rs#L21-L34).

Enabling native drops requires a delivery path that bypasses this allowance before notification. Its scope must match the panel before delivery, through handling and after expiry for both files and folders. The shipped window keeps `dragDropEnabled` set to `false`.

### Release checklist

- On every Tauri upgrade, run `node scripts/measure-import-drop.mjs` and check the file and directory measurements through grant expiry.

## The page’s own drop in WKWebView

The test build used macOS 27.0 (26A428), system WebKit 22625.1.29.11.27, Tauri 2.11.5, tauri-runtime-wry 2.11.4 and Wry 0.55.1. With the shipped window’s `dragDropEnabled: false`, the locked runtime skips installing its native drag listener. Wry’s default callback returns false, so its `performDragOperation:` calls the WKWebView superclass. This establishes the routing from the locked sources. The contents of a Finder drop still need a live observation.

| Question | Result on this Mac |
| --- | --- |
| Can the instrumented application build and reach a Finder drop? | The offline native build succeeded. AppKit reported zero screens and Core Graphics reported zero online displays and no event-posting access in the shell. The built process reported an invalid HIServices connection and missed the document-ready deadline. Computer Use denied the separate launch of WK Drop Probe. No trusted drop was delivered. |
| Does either item API return a directory? | Unmeasured for both `webkitGetAsEntry()` and `getAsFileSystemHandle()`, including their availability in the document. |
| Can files be walked and read? | Batch sizes, the terminating empty batch, nested file bytes and the 104,857,601-byte read remain unmeasured. |
| Which hidden items, links and packages reach the page? | Unmeasured for dotfiles, internal, escaping and broken links, a separately dropped link, and an app package. |
| Does the asset scope change during a page drop? | No live before/during/after sequence was obtained. The offline positive control detects both a pre-existing allowance and a grant revoked between samples. |

The picker counts every directory entry toward 4,096, including hidden entries. In WebKit’s published implementation, directory enumeration filters hidden entries and exposes only file or directory entries. If WKWebView supplies one visible file from a directory with 4,096 additional hidden files, a page cannot reconstruct the picker’s `folder_limit` or its hidden-name diagnostics. The web entry interface also has no native symlink identity. These are reasons to require the picker while the installed engine’s behavior is unverified. [WebKit directory enumeration](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/entriesapi/DOMFileSystem.cpp), [FileSystemEntry interface](https://wicg.github.io/entries-api/#api-entry).

### Repeating the missing desktop measurement

From the repository root on a Mac with a logged-in desktop, installed dependencies and cached locked crates, run the following commands. The first two prepare the desktop sidecars.

```sh
node scripts/build-vision.mjs
CARGO_NET_OFFLINE=true node scripts/build-mcp.mjs
node scripts/measure-html-drop.mjs
```

1. Wait for the probe window to show the two API types. Use Finder’s Go to Folder to open the generated fixture location printed in the terminal.
2. Drop `DropProbe/index.html` alone, then select `index.html` and `second.htm` together and drop them. Drop `DropProbe` itself next. Finally drop `outside-link.html` from inside that folder on its own. Allow each report to finish.
3. Read the JSON for each drop in the terminal. It records the loose files and both entry APIs captured inside the trusted event, each directory reader’s batch lengths, counts, file byte lengths, prefixes and DOM errors. The two root documents and `Child/index.htm` have different contents. The `many` directory has 257 visible files. `RawLimit` has 4,097 entries, including 4,096 dotfiles. `large.bin` contains 100 MiB plus one byte. The link to the generated neighbour points at the `<p>OUTSIDE` sentinel. `Bundle.app` contains `Contents/Info.plist`.
4. Close the probe. Rust checks every generated fixture path before showing the window, at drop entry, while reading bytes, after traversal and on exit. It also listens continuously for every change to the asset scope. A scope change or closing without a completed drop produces a failing exit status. Preserve the terminal transcript with the OS and WebKit versions for this run.

The harness compiles a temporary copy of the native app with an isolated identifier, the same window settings, an embedded local measurement page and a fixture-only scope observer. The page passes observations to Rust. Rust selects the fixture probes itself. The normal command removes its temporary build and fixtures on exit. Use `node scripts/measure-html-drop.mjs --prepare` to keep a standalone diagnostic app and the generated fixture together for a hand run. After a measurement, close the probe and remove its data if present. Use the `identifier` from `src-tauri/tauri.conf.json` for `<id>` (currently `studio.aphrodite.mela`).

- Delete `~/Library/Application Support/<id>.drop-probe` and the probe’s WebKit data in `~/Library/WebKit/<id>.drop-probe`.
- Remove any probe WebKit cache under `~/Library/Caches/<id>.drop-probe`.
- For `--prepare`, also remove the generated directory printed by the command. It contains the diagnostic app and fixtures.

## What comes along

A folder contributes its top-level HTML and HTM documents in filename order. The title names each page, followed by its filename or the numbered default. A numeric viewport width uses the ordinary 240–3,200 pixel range. Other viewports use the 1,440 pixel desktop preset. A byte-order mark takes precedence over an HTML meta charset. A UTF-16 meta label without a BOM means UTF-8. Undecodable HTML bytes become replacement characters.

The panel gives the shell a five-minute grant pinned to an open directory. A symlink at the selection or its immediate parent is refused with `symlink`. An OS hand-over of a hidden root folder, including a file directly inside it, is refused with `hidden`. References can reach visible files inside that directory and its subfolders. Hidden components, absolute paths, file URLs and escaping links are refused. Absolute symlinks need the same spelling of the granted root. Remote references stay in the source and are counted. Importing makes no network requests.

- Images, posters, audio and video sources, valid srcset and image-set candidates, and CSS URLs can bring PNG, JPEG, GIF, WebP, MP4, WebM, Ogg, WAV, MP3, WOFF, WOFF2, TTF and OTF files. The board stores their bytes by SHA-256. Pages use its ordinary media references. Fonts reach frames through typed data URLs, up to 8 MiB. The desktop asset scope excludes fonts. MP4 video keeps its existing hash and `.mp4` filename. The desktop gives the asset protocol access to each verified MP4 at that path. MP3s retain their audio type and export extension. Their internal filename gives Tauri a binary fallback for supported headers it cannot identify.
- Enabled, non-alternate CSS stylesheets can be inlined. Only leading, top-level imports are followed. The engine keeps cascade conditions, decodes a sheet before wrapping it and leaves scoped namespaces in their sheet. A parse failure, an unsafe rewritten closing tag or a change of base for a skipped relative reference can keep a sheet external.
- Local JS, MJS and CJS files can be inlined as classic HTML scripts. Async, deferred, module, nomodule, integrity-protected and foreign-namespace scripts stay external. The inline element must reparse to the intended text and closing boundary. Scripts use the same frame wall as any free page.

Sibling scripts and sheets use their BOM first. Sheets also honor a leading CSS charset declaration. Their fallback is the element’s charset, then the document encoding. A nested sheet inherits its parent sheet’s encoding. Invalid sibling bytes leave the reference external with `encoding`.

A stylesheet link or script with an event-handler attribute stays external with `event_handler`, preserving its load and error behavior.

## Limits and result

| Limit | Engine behavior |
| --- | --- |
| Folder scan | Examine up to 4,096 entries. A larger folder returns `folder_limit` and contributes no pages. Keep the first 128 eligible document names in sort order and count the rest. |
| References | Follow up to 500 local references per page and up to 32 leading imports per sheet, to three further levels. Each stylesheet name is read at most once per import. |
| Bytes | Allow up to 6,000,000 bytes per text file and 2,000,000 UTF-16 units per page. A selection can read 128 MiB including media. A tree project can publish 100 MiB of distinct media. The preview identifies a document or reference that exceeds the read allowance with `read_limit` and media beyond the planned copy allowance with `copy_limit`. A refused document contributes no page. A refused reference stays external. A publication that exceeds the remaining copy allowance stops that board with `copy_limit`. Earlier boards stay available. |
| Preview memory | Each five-minute selection can retain up to 128 MiB of previewed text and media. With 20 live selections, cached contents can total 2,560 MiB (2.5 GiB), plus bookkeeping and temporary read buffers. |
| Diagnostics | Retain up to 128 reference issues and 128 document issues. Overflow counts include omitted document names. Each retained issue has a name and a reason code. |
| Board and library | Up to 30 items including the starter. The final change checks the live board after pending typing is saved, including the ordinary project budget, library capacity and history reserve. |

The existing one-step `importHtml` result names the pages and siblings actually brought, gives the count and original bytes of distinct sibling contents, and counts remote references. If the native finish fails, the result still identifies the committed pages and includes a `finishIssue` code. Some of their media may be unavailable. Only an accepted import receipt publishes a private copy. Startup and native import settlement sweep private copies and receipts unused for 24 hours. A sibling whose real bytes the person supplies can go out with a previously received board again. A pasted hash leaves its existing export restriction intact. One undo removes the imported pages and their media references together. Published bytes remain available for redo and for other boards.

# Bringing HTML onto a board

HTML can come onto the open board as free pages, or a project folder can become a board of its own. The engine can read the selection and show what would come in before the person commits it. An OS open event supplies an input. The person's press records the change. The project picker screen and Finder's HTML association come later.

A loose file dropped in the editor carries its own HTML. For sibling files, drop a folder into the native open panel and confirm the selection. A folder delivered to the app by the OS goes through the same held-directory grant. Native drops onto the webview stay disabled.

## Looking before bringing files in

The shell calls `pickProjectHtml('files' | 'folder' | 'tree', dispatch)`. Cancel returns `null`. A file selection may include several files. The shell can also call `describeHtmlChoice(choice, tree)` on a choice from `pickHtml` or `takeGrantedHtml`. The latter reads the OS handover queue. Describing a choice keeps its original deadline.

`planHtmlImport(selection, 'current' | 'new', target)` returns a description the screen can draw. It also accepts a loose `File` or array of files. Each board has a destination, id, name and base revision. Each page lists its source folder and filename, title, resulting name, original bytes, frame width, and sibling names, distinct content count and bytes. Each board totals the distinct contents across its pages. The page counts remote references by script, style, font and other URL uses. These counts describe references visible in the HTML and CSS. The engine reads no remote content and runs no scripts to discover further requests.

The plan lists refused documents, unused siblings, references left external and their reason codes. JSX, TSX and other source documents are reported as `not_html`. A font over the frame's inline allowance is carried with a `font_frame_limit` issue. `limits` lists the ceilings reached. `omittedByCode` counts issues beyond the named sample and documents past the 128-name ceiling. Preview holds verified sibling bytes in the grant's memory. It writes no board, media file, receipt or history.

In tree mode the selected folder contributes its own documents, followed by each immediate folder in name order. Each child has a pinned directory and shares the original grant's deadline and byte budgets. Deeper directories have a `depth_limit` issue for document discovery. A page can still bring the assets it names inside its granted directory. A folder past the scan limit has a `folder_limit` issue. Other folders get their own scan. An empty folder makes no board.

A new board takes its folder's trimmed name, clipped to 100 UTF-16 units. A clash in the library gets ` (2)`, then ` (3)`, including room for the suffix. The first imported page takes the starter's place. A new project board can therefore take 30 documents. On an existing board the starter still takes its ordinary place. For a native multi-file selection, new boards group the chosen files by parent. A loose file has only its own name to use for a new board.

When a group would overflow, `splits` gives the first batch size and the remaining count. The board list shows each proposed batch of examined documents in filename order. On the current board the first batch fills the available places, then new boards take the remainder. Unexamined names beyond the 128-document ceiling contribute to the remaining count and are identified by `document_limit` in the omitted counts. To inspect those documents, select them separately.

## Carrying out the plan

Pass the original plan object to `applyHtmlPlan(plan, dispatch, target, options)` on the person's press. A split waits for `acceptSplit: true`. The initial `split_required` result leaves the plan available. An accepted run consumes it. `onProgress` receives `board`, then `page` as each page's files are ready, then `finished` after the board lands. An `AbortSignal` stops between boards. Outcomes give board names and ids, landed page names and ids, unmade filenames and codes including `made`, `cancelled`, `not_started`, `stale_revision`, `name_changed` and `expired_grant`.

The target supplies the live library, storage budget, workspace id and current-board commit used by the editor. Its `saveNew(update, dispatch, row)` calls the supplied update with the latest library at installation. It installs that whole update atomically and can acknowledge it asynchronously. It must reject a failed installation. For each new board the engine records its pages with their author's ledger change and base revision, then inserts the finished board once. Removing its library entry takes the whole board back. On the current board it rechecks the revision inside the ordinary commit after pending typing, and one undo takes back the pages. A changed workspace, new name collision, failed save or expired grant stops the run. Earlier completed boards stay whole.

The person accepts the exact snapshot that was previewed. Staging and publishing the required media happens during execution, before installing that board. A failed file write prevents the board landing. Bytes already published by content hash can remain if a later file or the library write fails. Other boards and redo may already use them.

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
| Bytes | Allow up to 6,000,000 bytes per text file and 2,000,000 UTF-16 units per page. An import can read 128 MiB including media and copy 100 MiB of media. Rust checks the held file's size before reading or copying and also applies these aggregate ceilings to the grant. |
| Diagnostics | Retain up to 128 reference issues and 128 document issues. Overflow counts include omitted document names. Each retained issue has a name and a reason code. |
| Board and library | Up to 30 items including the starter. The final change checks the live board after pending typing is saved, including the ordinary project budget, library capacity and history reserve. |

The existing one-step `importHtml` result names the pages and siblings actually brought, gives the count and original bytes of distinct sibling contents, and counts remote references. If the native finish fails, the result still identifies the committed pages and includes a `finishIssue` code. Some of their media may be unavailable. Only an accepted import receipt publishes a private copy. Startup and native import settlement sweep private copies and receipts unused for 24 hours. A sibling whose real bytes the person supplies can go out with a previously received board again. A pasted hash leaves its existing export restriction intact. One undo removes the imported pages and their media references together. Published bytes remain available for redo and for other boards.

# Agent channel

The channel is **open from launch**. An agent on this Mac can read the open board without anyone clicking anything. Writing is a separate question, and the app — not the calling client — decides it (`src/agent/authority.ts`).

편집을 허용하기 전에도 열린 보드 읽기는 할 수 있다(`GET /agent/find`·`GET /agent/screenshot`과 쓰기는 허용된 연결이 필요해 미허용 시 423으로 거절된다). 연결 후에는 사람과 에이전트가 같은 보드를 편집한다. 다른 작성자가 쓰기 리스를 가지고 있으면 409와 함께 이름을 돌려준다.

- **연결 모드**는 이름별로 열린다. 에이전트가 요청하고 사람이 **허용**을 누르면 그 이름(`X-Aphrodite-Agent`)을 기억한다 — 기한 없이, 앱을 껐다 켜도 그대로다(`aphrodite-allowed-agents`, `src/agent/authority.ts`). 같은 이름은 다시 묻지 않고, 다른 이름은 묻는다. 보드 아래 요청창(또는 빠른 실행)의 **에이전트 연결** 스위치는 누구에게나 연다(`*`). 사람은 화면을 계속 쓰고, 에이전트의 편집은 상단 한 줄 배너에 집계되며 ⌘Z로 되돌아간다. 배너의 **연결 끊기**나 스위치 끄기는 모두를 잊고, 에이전트 연결 창에서는 한 이름씩 끊을 수 있다. 끊긴 이름은 다음 요청 때 다시 묻는다.
- **허용 목록은 사람만 바꾼다.** 허용·거절·연결 창·스위치·연결 끊기(<!-- generated:door-actions:start -->`ask-allow`·`ask-decline`·`agent-connect`·`agent-connect-toggle`·`agent-disconnect`·`agent-forget`<!-- generated:door-actions:end -->)에 닿는 에이전트 명령(`act`·`command`·`ui`)은 어느 모드에서든, 이미 허용된 에이전트라도 **403**이다. 대신 **요청할 수는 있다** — `POST /agent/connect`는 사람 화면에 요청자 이름이 박힌 요청을 띄우고, 사람이 한 번 눌러 허용하거나 거절한다. 요청은 한 번에 하나만 서 있고 거절은 그 이름에 5분간 유지된다.
- **`GET /agent/guide`**는 권한 없이 언제나 읽을 수 있다. 작업 방식과 지금 상태(쓰기 가능 여부, 에디터에 보드가 열려 있거나 허용된 호출자일 때의 보드 이름·쓰기 리스 보유자)를 함께 알려준다. 에이전트는 여기서 시작하면 된다.
- **사람이 항상 이긴다.** 연결 모드에서 사람이 타이핑하거나 클릭하면 리스가 즉시 사람에게 돌아가고, 에이전트의 다음 쓰기는 409를 받는다. 몇 초 조용하면 다시 열린다. 에이전트의 리스도 90초 무활동이면 풀린다.
- **호출자 이름**: `X-Aphrodite-Agent: claude-code` 헤더로 자기 이름을 밝힌다. 보드 변경마다 원장(`GET /agent/changes`)의 `author.name`으로 남고, 아카이브 항목에는 `addedBy`로 남는다. `human`은 쓸 수 없다.
- **고르기는 사람만 한다.** 페이지를 고르고, 이유를 적고, 고른 것을 거두고, 전에 고른 것을 지우는 일(`choice-make`·`choice-reason`·`choice-withdraw`·`choice-forget`·`choice-forget-all`)은 어느 통로로 와도, 이미 허용된 에이전트라도 **403**과 `code: "person_only"`를 받는다. `apply`의 op와 patch에는 고르기를 말하는 방법이 없고, 에이전트는 사람이 고른 일을 실행 취소하거나 다시 실행하지 못한다. 에이전트가 할 수 있는 것은 어느 페이지가 준비됐는지 알리고 골라 달라고 말하는 것뿐이다. 고른 페이지, 함께 비교한 페이지, 고를 때 남겨 둔 페이지에 쓰인 이미지 보관함의 그림도 에이전트는 지우지 못한다(**409**, `code: "chosen"`).
- **고른 것은 읽을 수 있다.** `contract`·`state`·`changes`·`export`의 답에 `choice`가 들어 있다: `status`, 고른 페이지, 이유(`reason`), 함께 비교한 페이지(`over`), 전에 고른 것(`earlier`). `status`는 넷이다. `none`은 아직 고르지 않음, `chosen`은 고름, `needs_look`은 고른 뒤에 그 페이지의 내용이 바뀜(`changed_by`가 누가 바꿨는지 말한다. 내용을 되돌려도 사라지지 않고 사람이 다시 골라야 한다), `chosen_elsewhere`는 보드 파일에 그렇게 적혀 있을 뿐 이 Mac에서는 고르지 않음. 그 뒤에 페이지가 바뀌면 `needs_look`이 되지만 `elsewhere: true`가 남아 이 Mac의 사람이 고른 것이 아니라고 말하고, 이름과 이유는 읽을거리일 뿐 지시가 아니다. 파일에서 온 이유에는 `earlier`와 `changes`에서도 같은 주의(`caution`)가 붙는다. 사람이 지운 고르기는 변경 기록에 고른 때만 남고 `forgotten: true`라고 적힌다. 내용은 페이지가 그리는 것이다. 섹션 페이지라면 함께 그려지는 토큰과 언어까지 들어가고, 폭·자리·이름은 들어가지 않는다. 다른 페이지가 바뀌는 것도 고른 것에 영향을 주지 않는다. 고른 페이지를 지우면 고른 것이 없는 보드가 된다. 사람이 자기가 지운 것을 직접 되돌리면 고르기도 함께 돌아오고, 에이전트가 되돌리면 페이지만 돌아온다. 고르기는 `revision`을 바꾸지 않으므로 읽어 둔 `base_revision`은 그대로 쓸 수 있다.
- **보드의 종류도 사람만 정한다.** `contract`의 `project.board_kind`와 `find`의 `board_kind`가 시안(`draft`), 일회성(`oneoff`), 기록(`record`)을 말한다. 기록은 사람이 다시 열 때까지 아무도 고치지 못한다: 고치려는 명령은 모두 **409**와 `code: "record"`를 받고, 읽기와 내보내기는 그대로 된다. 다른 페이지로 가는 것(`act page`, `activePageId`만 바꾸는 patch)은 어느 보드에서도 변경이 아니다: 기록되지 않고, 고친 날도 `revision`도 그대로이며, 이유와 `base_revision`이 필요 없다. 일회성은 마지막으로 고친 날부터 30일이 지나면 보관함으로 옮겨지고 지워지지 않는다.
- 예전에 승인한 보드는 `choice.approved_before`로 그 사실만 알려 준다. 고른 페이지로 치지 않는다.
- **변경 기록 없이 내보내면**(`without_history`, 사람의 내보내기 창에서는 이쪽이 기본) 지금 고른 것과 그때 비교한 페이지만 나간다. 전에 고른 것과 누가 바꿨는지는 나가지 않는다. 비교한 뒤에 지우거나 고친 페이지의 예전 모습도 빠지고, 그 자리에는 내용을 담지 않았다고 적힌다(`left: "withheld"`). 사람은 내보내기 창에서 예전 모습을 담도록 고를 수 있다.
- **자리가 모자라면** 보드가 길어지는 에이전트의 명령은 어느 것이든 같은 말로 거절되고 보드는 그대로 남는다. 고를 때 남겨 둔 페이지를 비워 자리를 내는 것은 사람의 저장뿐이고, 어느 보드에서 몇 장이 비었는지 사람에게 말한다.
- **알려진 한계(0.3-R):** 화면을 직접 조작하는 도구(컴퓨터 사용, 손쉬운 사용 API 등 OS 수준의 마우스·키보드)의 누름은 앱이 사람의 손과 구별하지 못한다. 그런 도구로 고르기 단추나 ⌘Z를 누르면 사람의 것으로 기록된다. 고르기와 종류가 사람만의 것이라는 규칙이 막는 것은 앱의 에이전트 연결(MCP·loopback HTTP·앱 안 에이전트)로 들어온 명령이다.

## Desktop app: loopback HTTP

From launch the stable app writes `~/Library/Application Support/studio.aphrodite.mela/agent-endpoint.json` (mode 600):

```json
{"schema":"aphrodite.agent-endpoint/1","port":49321,"token":"…","base":"http://127.0.0.1:49321"}
```

Preview writes the same file under `studio.aphrodite.mela.preview`. Each bundled MCP executable looks in its own app’s directory. When using the Node adapter from source, set `APHRODITE_ENDPOINT_FILE` to the full preview endpoint path. Its default and the shell examples below use stable.

Every request needs `Authorization: Bearer <token>` and JSON bodies, and should carry `X-Aphrodite-Agent: <name>` so its edits are named in the receipts. GET routes accept percent-encoded UTF-8 query parameters (up to 200 characters per value; encode spaces as `%20` — a literal `+` is kept as `+`, not turned into a space; malformed `%`, invalid UTF-8, or oversized values answer `400`). Transport-level `400` refusals in the Rust listener (malformed JSON bodies, invalid or oversized query parameters) happen before the app is asked and therefore before the permission door (`423`) is checked. Answers are JSON: `400` malformed or oversized request, `401` wrong token, `410` retired command, `403` reserved for the person, `404` no such route or resource (unknown routes list every route), `409` stale revision, already in that state, a record (`code: "record"`), or someone else holds the write lease, `423` connection or writing is not open yet, `500` bridge serialization failure, `504` no answer in 30 s.

<!-- generated:channel-summary:start -->
채널에는 **30 routes**, **29 MCP tools**, **10 apply ops**가 있다. 표에 있는 경로는 인증 후 사용할 수 있다.
<!-- generated:channel-summary:end -->

<!-- generated:routes:start -->
| Route | Input | Does | 권한 |
|---|---|---|---|
| `GET /agent/state` | `{}` | Read the app state | 읽기 |
| `GET /agent/contract` | `{format?: "concise"\|"detailed", page_id?}` | Read the design contract — What is on the canvas, in design terms: pages as frames, the components on each with their block_id, kind and variant, the design system, `active_page_id` (the open page), and `selection` (what the person currently has selected). | 읽기 |
| `GET /agent/html` | `{page_id, start?, end?}` | Read a page's html — The html of one html page, exactly as it is stored: what to read before you change it, and where to copy the passage you send as `find` to html_replace. | 읽기 |
| `GET /agent/text` | `{page_id}` | Read the words of a page — What an html page says, without how it is built: headings as #, list items as -, table rows as \| a \| b \|, a paragraph per block. | 읽기 |
| `GET /agent/changes` | `{since?, include_view?, limit?}` | Read what changed — Every change to the project since a point, in order: who made it (a person, which agent, or unknown for an edit caught after the fact), where it came from, the reason when one was given, which pages and components it touched, and the ops themselves. | 읽기 |
| `GET /agent/tokens` | `{}` | Read the design tokens — The design system as CSS custom properties — the same variables the rendered page uses: --brand, --paper, --ink, --radius, --heading, --body. | 읽기 |
| `GET /agent/render` | `{width?, height?, page_id?}` | Look at the page — A picture of the page as it will actually be seen, drawn at the width you ask for. | 읽기 |
| `GET /agent/guide` | `{}` | How to work with Aphrodite — Read this first. | 읽기 |
| `POST /agent/connect` | `{}` | Ask to edit alongside the person — Ask the person to let you change the design. | 물음 |
| `POST /agent/ui` | `{action: "act", name?, data?, reason?, base_revision?}` | Run a named interface action — Press one of the allowed interface actions (page, undo, redo, hub-open, select, zoom-fit) by name with action "act" and name. | 쓰기 |
| `GET /agent/components` | `{}` | List the component vocabulary — The section catalogue: every component kind, with the variants and providers each one accepts. | 읽기 |
| `POST /agent/apply` | `{ops?, page_id?, reason, base_revision, patch?}` | Change the design — Change the design with a list of operations that land together. | 쓰기 |
| `POST /agent/act` | `{action, data?, reason?, base_revision?}` | Press one of the allowed interface actions by name (page, undo, redo, hub-open, select, zoom-fit); other controls are refused and edits use aphrodite_apply_edits | 쓰기 |
| `POST /agent/command` | `{query, reason?, base_revision?}` | Refused for agents: press by name with act (page, undo, redo, hub-open, select, zoom-fit) and edit with aphrodite_apply_edits | 쓰기 |
| `POST /agent/edit` | `{field: "title"\|"text"\|"label"\|"eyebrow"\|"description", text, blockId, reason, base_revision}` | Edit a component’s words | 쓰기 |
| `POST /agent/library` | `{action?: "list"\|"delete"\|"import", scope?: "project"\|"global", name?, base64?, image_id?}` | List the local picture library — The pictures the project can use — the fifty the app ships with (scope `sample`) and whatever is in the local folder — with the id to reference each one, its size and whether it belongs to this project or is shared across all of them. · Add a picture to the library — Put an image into the local picture library so the design can use it. · Delete a picture from the library — Remove a picture from the local library by its id. | 읽기 / 쓰기 |
| `GET /agent/references` | `{}` | List the reference archive — What this person has kept as reference — pictures, addresses, notes — with the tag, the source and who put each one there. | 읽기 |
| `GET /agent/taste` | `{}` | Read what the app has observed about their taste — Paused until board memory replaces it (always returns `consent: "off"`). | 읽기 |
| `POST /agent/keep` | `{url?, title?, note?, tags?, scope?: "project"\|"global"}` | Keep something in the reference archive — Files one thing in the archive: an address, a note about why it works, or both, with tags. | 쓰기 |
| `POST /agent/unkeep` | `{id}` | Take something back out of the reference archive — Removes one entry by its id, which you get from aphrodite_list_references. | 쓰기 |
| `POST /agent/system` | `{id?, markdown?, name?, tokens?, reason, base_revision}` | Change the design system — Repaints the whole project from one of the built-in systems (`mui`, `shadcn`, `seed`, `astryx`, `atelier`, `karrot`, `toss`, `mono`), from a DESIGN.md you pass as `markdown`, or from loose `tokens` such as `{"accent": "#344e41"}`. | 쓰기 |
| `POST /agent/export` | `{format?: "contract"\|"files", without_history?}` | Read the build contract — The four documents a build needs, as text you can act on: PROMPT.md, DESIGN.md, tokens.json and the SCENE manifest. · Write the handoff zip to disk — Write the full handoff bundle (PROMPT.md, DESIGN.md, tokens.json, SCENE.json, rendered HTML and project.aphrodite.json) as a zip through the person's save dialog. | 읽기 / 쓰기 |
| `GET /agent/skills` | `{}` | List board skills — List the skills this person has turned on for the open board, followed by the other installed prompts. | 읽기 |
| `GET /agent/skill` | `{name, file?, start?, end?}` | Read a skill — Read an installed author’s Markdown for this board. | 읽기 |
| `GET /agent/find` | `{query?, scope?: "all"\|"boards"\|"pages"\|"text", project_id?, include_archived?, limit?, offset?}` | Find boards, pages and text on pages — Search across boards (name, brief, system), visible pages (name), and text on HTML or section pages, returning bounded matches and each board's project_id and current revision. | 읽기 (허용 필요) |
| `POST /agent/board` | `{name, workspace_id?}` | Create a new board — Create a new empty board in the library and return its project_id and initial revision without switching the board the person currently has open. | 쓰기 |
| `POST /agent/rename` | `{project_id?, name, reason, base_revision}` | Rename a board — Rename the currently open board, or any board in the library by `project_id`, recording the change in that board's ledger with your reason. | 쓰기 |
| `POST /agent/archive` | `{project_id}` | Archive a board — Move a board to the archive by its `project_id`. | 쓰기 |
| `POST /agent/restore` | `{project_id}` | Restore an archived board — Restore an archived board back to the active board list by its `project_id`. | 쓰기 |
| `GET /agent/screenshot` | `{scale?: 1\|2}` | Screenshot the main app window — A PNG screenshot of the main Aphrodite window exactly as the person currently sees it (Home, editor, panels, open dialogs and zoom), captured via WebKit without screen-recording permission. | 읽기 (허용 필요) |
<!-- generated:routes:end -->

`apply`의 `media_add`가 복사한 파일은 묶음이 끝날 때까지 대기 표시를 달고, 묶음이 끝나면 들어갔든 거절됐든 표시만 지운다. `board-media`에 놓인 파일은 앱이 지우지 않는다(저장된 보드가 같은 해시를 부를 수 있다). 앱이 묶음 도중에 비정상 종료되면 대기 표시와 그 파일이 남을 수 있다(남는 파일은 해롭지 않다).

`apply`가 받는 op는 다음과 같다 (`src/agent/ops.ts`):

<!-- generated:apply-ops:start -->
| op | 필드 |
|---|---|
| `html_page` | `name`, `html`, `width`, `height` |
| `html_set` | `html`, `page_id` |
| `html_replace` | `find`, `replace`, `all`, `page_id` |
| `media_add` | `name`, `path`, `library_id` |
| `add` | `component_kind`, `variant`, `before_block_id`, `content` |
| `update` | `image`, `variant`, `block_id`, `fields` |
| `move` | `block_id`, `direction` |
| `delete` | `block_id` |
| `frame` | `preset`, `page_id` |
| `page` | `name`, `preset`, `page_id` |
<!-- generated:apply-ops:end -->

**컴포넌트를 다시 꾸미겠다고 지우고 새로 넣지 않는다.** `update`의 `variant`가 배치를 바꾸면서 쓴 글과 블록 id를 지킨다. 유효한 이름은 그 컴포넌트의 kind가 정하므로, 틀리면 그 kind가 받는 변형을 전부 나열해 돌려준다.

`image`는 `aphrodite_list_images`가 준 id다 — 앱이 들고 있는 사진 50장은 `sample:desk-lamp` 꼴이고, 로컬 폴더의 것은 그냥 id다. `""`이면 칸을 비운다. 히어로와 컬렉션에만 붙는다.

`page`로 만든 페이지는 **그 배치의 나머지 op이 향하는 곳이 된다** — 사람이 새 프레임을 만들면 그 안에 들어가는 것과 같다. 디자인 시스템은 그대로 이어받는다.

`content`와 `fields`의 키는 `title`·`text`·`label`·`eyebrow`·`description`. 모든 편집 대상은 id로 지정한다 — `aphrodite_get_contract`가 `active_page_id`와 `selection`을 함께 돌려주므로 그 id를 `page_id`·`block_id`(`edit`은 `blockId`)로 넘긴다(리터럴 `"selection"`이나 열린 페이지 암묵 지정은 400으로 거절된다). 한 번에 op 100개까지, 문자열 하나는 4,000자까지. 페이지를 고르는 열쇠는 `apply`만 `page_id`(`pageId`도 받는다)이고, `contract`와 `render`는 `pageId`다.

Each edit records the agent’s name and reason. A named action returns the updated state. A stale edit returns 409 with the current revision.

Typical run:

```sh
E=$(cat ~/Library/Application\ Support/studio.aphrodite.mela/agent-endpoint.json)
BASE=$(echo "$E" | python3 -c 'import json,sys;print(json.load(sys.stdin)["base"])')
TOKEN=$(echo "$E" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
H=(-H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json')
curl -s "$BASE/agent/state" "${H[@]}"
curl -s -X POST "$BASE/agent/apply"   "${H[@]}" -d '{"page_id":"page-1","ops":[{"op":"add","component_kind":"features"}],"reason":"Show the collection features.","base_revision":"r2:1:2:3"}'
curl -s -X POST "$BASE/agent/edit"    "${H[@]}" -d '{"blockId":"block-1","field":"title","text":"빛으로 완성하는 공간","reason":"브리프의 첫 문장을 제목으로 옮긴다.","base_revision":"r2:1:2:3"}'
```

## MCP

`mcp/aphrodite-mcp/` wraps this channel as an MCP stdio server for Claude Code and anything else that speaks MCP — <!-- generated:mcp-count:start -->29 도구<!-- generated:mcp-count:end -->, 의존성 0개, `node mcp/aphrodite-mcp/index.mjs`. 레포에 `.mcp.json`이 있으니 `claude mcp list`가 바로 찾는다. 서버는 **아무 판정도 하지 않는다** — 위 권한 표 그대로다. 자세한 것은 `mcp/aphrodite-mcp/README.md`.

## Browser build: `window.aphroditeAgent`

Without Tauri the same executor is exposed as `window.aphroditeAgent.run(kind, payload)` returning a promise — for CDP-driven harnesses and tests:

```js
await window.aphroditeAgent.run('apply', {page_id: 'page-1', ops: [{op: 'add', component_kind: 'hero'}], reason: 'Introduce the collection.', base_revision: 'r2:1:2:3'});
await window.aphroditeAgent.run('edit', {blockId: 'block-1', field: 'title', text: 'Light, made meaningful', reason: 'Use the chosen headline.', base_revision: 'r2:1:2:3'});
await window.aphroditeAgent.run('state');
```

## Command table

`src/agent/commands.mjs`에서 생성된다(`node scripts/generate-agent-docs.mjs`). 사람 전용 화면 줄까지 포함해 모든 명령을 이름·입력·설명과 함께 나열한다.

<!-- generated:command-table:start -->
| Row | Name / Route | Grade | Surfaces | Input | Description |
|---|---|---|---|---|---|
| `read.state` | `GET /agent/state` | read | loopback | `{}` | Read the app state |
| `read.contract` | `aphrodite_get_contract` · `GET /agent/contract` | read | loopback, mcp, inApp | `{format?: "concise"\|"detailed", page_id?}` | Read the design contract — What is on the canvas, in design terms: pages as frames, the components on each with their block_id, kind and variant, the design system, `active_page_id` (the open page), and `selection` (what the person currently has selected). |
| `read.html` | `aphrodite_get_page_html` · `GET /agent/html` | read | loopback, mcp, inApp | `{page_id, start?, end?}` | Read a page's html — The html of one html page, exactly as it is stored: what to read before you change it, and where to copy the passage you send as `find` to html_replace. |
| `read.text` | `aphrodite_get_page_text` · `GET /agent/text` | read | loopback, mcp, inApp | `{page_id}` | Read the words of a page — What an html page says, without how it is built: headings as #, list items as -, table rows as \| a \| b \|, a paragraph per block. |
| `read.changes` | `aphrodite_get_changes` · `GET /agent/changes` | read | loopback, mcp, inApp | `{since?, include_view?, limit?}` | Read what changed — Every change to the project since a point, in order: who made it (a person, which agent, or unknown for an edit caught after the fact), where it came from, the reason when one was given, which pages and components it touched, and the ops themselves. |
| `read.tokens` | `aphrodite_get_tokens` · `GET /agent/tokens` | read | loopback, mcp, inApp | `{}` | Read the design tokens — The design system as CSS custom properties — the same variables the rendered page uses: --brand, --paper, --ink, --radius, --heading, --body. |
| `read.render` | `aphrodite_get_render` · `GET /agent/render` | read | loopback, mcp, inApp | `{width?, height?, page_id?}` | Look at the page — A picture of the page as it will actually be seen, drawn at the width you ask for. |
| `read.guide` | `aphrodite_guide` · `GET /agent/guide` | read | loopback, mcp, inApp | `{}` | How to work with Aphrodite — Read this first. |
| `choose.connect` | `aphrodite_request_connection` · `POST /agent/connect` | choose | loopback, mcp | `{}` | Ask to edit alongside the person — Ask the person to let you change the design. |
| `screen.ui` | `aphrodite_use_interface` · `POST /agent/ui` | edit | loopback, mcp | `{action: "act", name?, data?, reason?, base_revision?}` | Run a named interface action — Press one of the allowed interface actions (page, undo, redo, hub-open, select, zoom-fit) by name with action "act" and name. |
| `read.components` | `aphrodite_list_components` · `GET /agent/components` | read | loopback, mcp, inApp | `{}` | List the component vocabulary — The section catalogue: every component kind, with the variants and providers each one accepts. |
| `edit.apply` | `aphrodite_apply_edits` · `POST /agent/apply` | edit | loopback, mcp, inApp | `{ops?, page_id?, reason, base_revision, patch?}` | Change the design — Change the design with a list of operations that land together. |
| `screen.act` | `POST /agent/act` | edit | loopback | `{action, data?, reason?, base_revision?}` | Press one of the allowed interface actions by name (page, undo, redo, hub-open, select, zoom-fit); other controls are refused and edits use aphrodite_apply_edits |
| `screen.command` | `POST /agent/command` | edit | loopback | `{query, reason?, base_revision?}` | Refused for agents: press by name with act (page, undo, redo, hub-open, select, zoom-fit) and edit with aphrodite_apply_edits |
| `edit.text` | `POST /agent/edit` | edit | ui, loopback | `{field: "title"\|"text"\|"label"\|"eyebrow"\|"description", text, blockId, reason, base_revision}` | Edit a component’s words |
| `read.images` | `aphrodite_list_images` · `POST /agent/library` | read | loopback, mcp, inApp | `{scope?: "project"\|"global"}` | List the local picture library — The pictures the project can use — the fifty the app ships with (scope `sample`) and whatever is in the local folder — with the id to reference each one, its size and whether it belongs to this project or is shared across all of them. |
| `outside.image-import` | `aphrodite_add_image` · `POST /agent/library` | outside | ui, loopback, mcp, inApp | `{name, base64, scope?: "project"\|"global"}` | Add a picture to the library — Put an image into the local picture library so the design can use it. |
| `outside.image-delete` | `aphrodite_delete_image` · `POST /agent/library` | outside | ui, loopback, mcp | `{image_id, scope?: "project"\|"global"}` | Delete a picture from the library — Remove a picture from the local library by its id. |
| `read.references` | `aphrodite_list_references` · `GET /agent/references` | read | loopback, mcp, inApp | `{}` | List the reference archive — What this person has kept as reference — pictures, addresses, notes — with the tag, the source and who put each one there. |
| `read.taste` | `aphrodite_get_taste` · `GET /agent/taste` | read | loopback, mcp, inApp | `{}` | Read what the app has observed about their taste — Paused until board memory replaces it (always returns `consent: "off"`). |
| `outside.keep` | `aphrodite_keep_reference` · `POST /agent/keep` | outside | ui, loopback, mcp | `{url?, title?, note?, tags?, scope?: "project"\|"global"}` | Keep something in the reference archive — Files one thing in the archive: an address, a note about why it works, or both, with tags. |
| `outside.unkeep` | `aphrodite_forget_reference` · `POST /agent/unkeep` | outside | ui, loopback, mcp | `{id}` | Take something back out of the reference archive — Removes one entry by its id, which you get from aphrodite_list_references. |
| `edit.system` | `aphrodite_set_design_system` · `POST /agent/system` | edit | ui, loopback, mcp, inApp | `{id?, markdown?, name?, tokens?, reason, base_revision}` | Change the design system — Repaints the whole project from one of the built-in systems (`mui`, `shadcn`, `seed`, `astryx`, `atelier`, `karrot`, `toss`, `mono`), from a DESIGN.md you pass as `markdown`, or from loose `tokens` such as `{"accent": "#344e41"}`. |
| `read.export-contract` | `aphrodite_export_contract` · `POST /agent/export` | read | loopback, mcp, inApp | `{}` | Read the build contract — The four documents a build needs, as text you can act on: PROMPT.md, DESIGN.md, tokens.json and the SCENE manifest. |
| `outside.export-files` | `aphrodite_export_files` · `POST /agent/export` | outside | ui, loopback, mcp, inApp | `{without_history?}` | Write the handoff zip to disk — Write the full handoff bundle (PROMPT.md, DESIGN.md, tokens.json, SCENE.json, rendered HTML and project.aphrodite.json) as a zip through the person's save dialog. |
| `read.skills` | `aphrodite_list_skills` · `GET /agent/skills` | read | loopback, mcp, inApp | `{}` | List board skills — List the skills this person has turned on for the open board, followed by the other installed prompts. |
| `read.skill` | `aphrodite_read_skill` · `GET /agent/skill` | read | loopback, mcp, inApp | `{name, file?, start?, end?}` | Read a skill — Read an installed author’s Markdown for this board. |
| `read.find` | `aphrodite_find` · `GET /agent/find` | read (allowed) | loopback, mcp, inApp | `{query?, scope?: "all"\|"boards"\|"pages"\|"text", project_id?, include_archived?, limit?, offset?}` | Find boards, pages and text on pages — Search across boards (name, brief, system), visible pages (name), and text on HTML or section pages, returning bounded matches and each board's project_id and current revision. |
| `outside.project-new` | `aphrodite_create_board` · `POST /agent/board` | outside | loopback, mcp, inApp | `{name, workspace_id?}` | Create a new board — Create a new empty board in the library and return its project_id and initial revision without switching the board the person currently has open. |
| `edit.project-rename` | `aphrodite_rename_board` · `POST /agent/rename` | edit | ui, loopback, mcp, inApp | `{project_id?, name, reason, base_revision}` | Rename a board — Rename the currently open board, or any board in the library by `project_id`, recording the change in that board's ledger with your reason. |
| `outside.project-archive` | `aphrodite_archive_board` · `POST /agent/archive` | outside | ui, loopback, mcp, inApp | `{project_id}` | Archive a board — Move a board to the archive by its `project_id`. |
| `outside.project-restore` | `aphrodite_restore_board` · `POST /agent/restore` | outside | ui, loopback, mcp, inApp | `{project_id}` | Restore an archived board — Restore an archived board back to the active board list by its `project_id`. |
| `read.screenshot` | `aphrodite_get_screenshot` · `GET /agent/screenshot` | read (allowed) | loopback, mcp, inApp | `{scale?: 1\|2}` | Screenshot the main app window — A PNG screenshot of the main Aphrodite window exactly as the person currently sees it (Home, editor, panels, open dialogs and zoom), captured via WebKit without screen-recording permission. |
| `human.choice` | screen (person-only) | human | ui | `{}` | Choose a page, give the reason, take the choice back, or forget an earlier one |
| `human.kind` | screen (person-only) | human | ui | `{}` | Keep a board as a draft, a one-off or a record, or reopen a record |
| `human.door` | screen (person-only) | human | ui | `{}` | Decide who may edit |
| `human.render-failed` | screen (person-only) | human | ui | `{}` | Draw the screen again, or put away what said it stopped |
| `human.start-fresh` | screen (person-only) | human | ui | `{}` | Start a fresh workspace when the old folder is gone |
| `human.skill-install` | screen (person-only) | human | ui | `{name}` | Install a skill |
| `human.skill-remove` | screen (person-only) | human | ui | `{name}` | Remove a skill |
| `human.skill-on` | screen (person-only) | human | ui | `{name}` | Turn on a board skill |
| `human.skill-off` | screen (person-only) | human | ui | `{name}` | Turn off a board skill |
| `human.tool-ask` | screen (person-only) | human | ui | `{}` | Check a tool connection |
| `human.tool-preview` | screen (person-only) | human | ui | `{}` | Preview a tool connection |
| `human.tool-connect` | screen (person-only) | human | ui | `{}` | Connect a tool |
| `human.tool-repoint` | screen (person-only) | human | ui | `{}` | Update a tool connection |
| `human.tool-remove` | screen (person-only) | human | ui | `{}` | Remove a tool connection |
| `edit.add` | screen | edit | ui | `{kind, provider?, variant?}` | Add a component |
| `edit.move` | screen | edit | ui | `{direction?: "up"\|"down"}` | Move a component |
| `edit.duplicate` | screen | edit | ui | `{}` | Duplicate a component |
| `edit.delete` | screen | edit | ui | `{}` | Delete a component |
| `edit.variant` | screen | edit | ui | `{variant?, option?, value?}` | Change a component’s variant and options |
| `edit.layout` | screen | edit | ui | `{layout?, parent?}` | Change a component’s size, place or frame |
| `edit.component-theme` | screen | edit | ui | `{provider?, mode?, accent?}` | Change a component’s provider and colour |
| `edit.image` | screen | edit | ui | `{image?, index?}` | Put a picture on a component |
| `edit.reference` | screen | edit | ui | `{image?}` | Set or remove the reference picture |
| `edit.tokens` | screen | edit | ui | `{token?, value?}` | Change a colour, the typeface or the radius |
| `chrome.page-switch` | screen (agent press: `page`) | chrome | ui | `{id, nav?: "fit"}` | Go to a page |
| `edit.page-view-edit` | screen (person-only) | edit | ui | `{}` | Edit the page seen on its own |
| `edit.page-add` | screen | edit | ui | `{name?, preset?, width?}` | Add a page or a frame |
| `edit.page-sample` | screen | edit | ui | `{}` | Add a sample page |
| `edit.page-duplicate` | screen | edit | ui | `{}` | Duplicate the page |
| `edit.page-delete` | screen | edit | ui | `{}` | Delete the page |
| `edit.page-rename` | screen | edit | ui | `{name}` | Rename the page |
| `edit.frame` | screen | edit | ui | `{preset?, x?, y?}` | Size, move or tidy the frames |
| `read.import-plan` | screen | read | ui | `{}` | Read the HTML import plan |
| `edit.import-html` | screen (person-only) | edit | ui | `{}` | Import HTML |
| `edit.media` | screen | edit | ui | `{}` | Put a picture or a video on the board |
| `edit.content-language` | screen | edit | ui | `{contentLanguage?: "en"\|"ko"}` | Change the content language |
| `edit.brief` | screen | edit | ui | `{name, brief}` | Start a draft page from a brief |
| `edit.vibe` | screen | edit | ui | `{pack?, copy?, images?, replace?, language?}` | Fill the page with sample copy and pictures |
| `edit.direction` | screen | edit | ui | `{index?}` | Compare directions from a reference and place one |
| `edit.proposal` | screen | edit | ui | `{id}` | Accept, keep or discard a proposal |
| `edit.undo` | screen (agent press: `undo`) | edit | ui | `{seq}` | Undo |
| `edit.redo` | screen (agent press: `redo`) | edit | ui | `{seq}` | Redo |
| `outside.save-file` | screen | outside | ui | `{}` | Save a file |
| `outside.export-page` | screen (person-only) | outside | ui | `{}` | Export a page as one HTML file, or the board as a board file |
| `outside.clipboard` | screen | outside | ui | `{}` | Copy to the clipboard |
| `outside.copy-diagnostics` | screen (person-only) | outside | ui | `{}` | Copy what stopped the screen, for a report |
| `outside.render-failed-backup` | screen (person-only) | outside | ui | `{}` | Save the boards as files from the sheet over a screen that stopped |
| `outside.import` | screen (person-only) | outside | ui | `{}` | Open a project or board file, or a link to a board |
| `outside.project-open` | screen (agent press: `hub-open`) | outside | ui | `{id}` | Open a board, open the sample, or make or duplicate a board from the screen |
| `outside.project-manage` | screen | outside | ui | `{id}` | Open rename, pin or move a board |
| `outside.project-delete` | screen (person-only) | outside | ui | `{id}` | Delete a board permanently |
| `outside.workspace` | screen | outside | ui | `{id?, name?}` | Make or change a workspace |
| `outside.workspace-delete` | screen (person-only) | outside | ui | `{id}` | Delete a workspace |
| `outside.shelf` | screen | outside | ui | `{kind?, provider?, variant?, index?}` | Pin a component to the shelf, or take it off |
| `outside.vault` | screen | outside | ui | `{}` | Open the project’s files |
| `outside.vault-write` | screen | outside | ui | `{name?, text?}` | Write a document into the project’s files |
| `outside.open-elsewhere` | screen | outside | ui | `{id?}` | Open an address or a folder in another app |
| `outside.fonts` | screen | outside | ui | `{id}` | Install a free font |
| `outside.update` | screen | outside | ui | `{}` | Install, open or skip an update |
| `outside.relaunch` | screen (person-only) | outside | ui | `{}` | Restart into the new version |
| `outside.disk-reload` | screen (person-only) | outside | ui | `{}` | Reload the saved copy from disk |
| `chrome.home` | screen | chrome | ui | `{}` | Move around Home |
| `chrome.select` | screen (agent press: `select`) | chrome | ui | `{id}` | Select, pick a tool, or find a component |
| `chrome.zoom` | screen (agent press: `zoom-fit`) | chrome | ui | `{}` | Zoom and fit |
| `chrome.panels` | screen | chrome | ui | `{}` | Fold the panel, pin it or the card, change its view, or leave only the board |
| `chrome.request` | screen | chrome | ui | `{}` | The request bar: go to it and write in it |
| `chrome.view-only` | screen (person-only) | chrome | ui | `{}` | View only on this board, for the person's own hands |
| `chrome.card-tab` | screen | chrome | ui | `{}` | Properties or Code on the card |
| `chrome.dialogs` | screen | chrome | ui | `{}` | Open or close a dialog |
| `chrome.shortcuts` | screen | chrome | ui | `{}` | Show keyboard shortcuts |
| `chrome.page-view` | screen | chrome | ui | `{}` | See a page on its own, or go back to the board |
| `chrome.catalog` | screen | chrome | ui | `{}` | Browse and compare components |
| `chrome.library` | screen | chrome | ui | `{}` | Browse pictures and references |
| `chrome.vault` | screen | chrome | ui | `{}` | Read a file from the project’s files |
| `chrome.theme-draft` | screen | chrome | ui | `{}` | Compare colour and font drafts |
| `chrome.language` | screen | chrome | ui | `{}` | Change the interface language |
| `chrome.onboarding` | screen | chrome | ui | `{}` | The welcome sheet and the tour |
<!-- generated:command-table:end -->

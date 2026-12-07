# Aphrodite MCP server

Lets an agent read and change an Aphrodite design through [MCP](https://modelcontextprotocol.io). It is a thin adapter over the app's loopback channel: it finds the running app, forwards one tool call to one route, and hands the answer back. **No dependencies** — nothing to install.

## Connect it

Claude Code, from this repository (a `.mcp.json` is already here — approve it when prompted):

```sh
claude mcp list          # aphrodite · pending approval → run `claude` and approve
```

Anywhere else, or from another folder:

```sh
claude mcp add --transport stdio aphrodite -- node /path/to/aphrodite-mela/mcp/aphrodite-mcp/index.mjs
```

Codex:

```sh
codex mcp add aphrodite -- node /path/to/aphrodite-mela/mcp/aphrodite-mcp/index.mjs
codex mcp get aphrodite
```

Anything else that speaks MCP over stdio: run `node /path/to/mcp/aphrodite-mcp/index.mjs`. The working directory does not matter.

An agent with only a shell needs none of this — the channel is plain HTTP:

```sh
E=$(cat ~/Library/Application\ Support/studio.aphrodite.mela/agent-endpoint.json)
BASE=$(echo "$E" | python3 -c 'import json,sys;print(json.load(sys.stdin)["base"])')
TOKEN=$(echo "$E" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
curl -s "$BASE/agent/guide" -H "Authorization: Bearer $TOKEN" -H 'X-Aphrodite-Agent: codex'
```

Open Aphrodite first: the server reads `~/Library/Application Support/studio.aphrodite.mela/agent-endpoint.json` to find it. Port and token change every launch, so nothing is stored here.

## The tools

<!-- generated:mcp-tools:start -->
**29 MCP tools**, generated from `src/agent/commands.mjs`:

| Tool | Reads / writes | Input | For |
|---|---|---|---|
| `aphrodite_guide` | read | `{}` | How to work with Aphrodite — Read this first. |
| `aphrodite_request_connection` | asks | `{}` | Ask to edit alongside the person — Ask the person to let you change the design. |
| `aphrodite_get_contract` | read | `{format?: "concise"\|"detailed", page_id?}` | Read the design contract — What is on the canvas, in design terms: pages as frames, the components on each with their block_id, kind and variant, the design system, `active_page_id` (the open page), and `selection` (what the person currently has selected). |
| `aphrodite_get_page_html` | read | `{page_id, start?, end?}` | Read a page's html — The html of one html page, exactly as it is stored: what to read before you change it, and where to copy the passage you send as `find` to html_replace. |
| `aphrodite_get_page_text` | read | `{page_id}` | Read the words of a page — What an html page says, without how it is built: headings as #, list items as -, table rows as \| a \| b \|, a paragraph per block. |
| `aphrodite_get_changes` | read | `{since?, include_view?, limit?}` | Read what changed — Every change to the project since a point, in order: who made it (a person, which agent, or unknown for an edit caught after the fact), where it came from, the reason when one was given, which pages and components it touched, and the ops themselves. |
| `aphrodite_get_tokens` | read | `{}` | Read the design tokens — The design system as CSS custom properties — the same variables the rendered page uses: --brand, --paper, --ink, --radius, --heading, --body. |
| `aphrodite_get_render` | read | `{width?, height?, page_id?}` | Look at the page — A picture of the page as it will actually be seen, drawn at the width you ask for. |
| `aphrodite_list_components` | read | `{}` | List the component vocabulary — The section catalogue: every component kind, with the variants and providers each one accepts. |
| `aphrodite_list_references` | read | `{}` | List the reference archive — What this person has kept as reference — pictures, addresses, notes — with the tag, the source and who put each one there. |
| `aphrodite_get_taste` | read | `{}` | Read what the app has observed about their taste — The taste file: what this person keeps choosing, each line with a count and the evidence behind it. |
| `aphrodite_keep_reference` | write | `{url?, title?, note?, tags?, scope?: "project"\|"global"}` | Keep something in the reference archive — Files one thing in the archive: an address, a note about why it works, or both, with tags. |
| `aphrodite_forget_reference` | write | `{id}` | Take something back out of the reference archive — Removes one entry by its id, which you get from aphrodite_list_references. |
| `aphrodite_set_design_system` | write | `{id?, markdown?, name?, tokens?, reason, base_revision}` | Change the design system — Repaints the whole project from one of the built-in systems (`mui`, `shadcn`, `seed`, `astryx`, `atelier`, `karrot`, `toss`, `mono`), from a DESIGN.md you pass as `markdown`, or from loose `tokens` such as `{"accent": "#344e41"}`. |
| `aphrodite_export_contract` | read | `{}` | Read the build contract — The four documents a build needs, as text you can act on: PROMPT.md, DESIGN.md, tokens.json and the SCENE manifest. |
| `aphrodite_list_images` | read | `{scope?: "project"\|"global"}` | List the local picture library — The pictures the project can use — the fifty the app ships with (scope `sample`) and whatever is in the local folder — with the id to reference each one, its size and whether it belongs to this project or is shared across all of them. |
| `aphrodite_apply_edits` | write | `{ops?, page_id?, reason, base_revision, patch?}` | Change the design — Change the design with a list of operations that land together. |
| `aphrodite_use_interface` | write | `{action: "command"\|"act", query?, name?, data?, reason?, base_revision?}` | Run a named interface action — Press one of the allowed interface actions (page, undo, redo, hub-open, select, zoom-fit) by name with action "act" and name; palette "command" calls are refused for agents. |
| `aphrodite_add_image` | write | `{name, base64, scope?: "project"\|"global"}` | Add a picture to the library — Put an image into the local picture library so the design can use it. |
| `aphrodite_delete_image` | write, destructive | `{image_id, scope?: "project"\|"global"}` | Delete a picture from the library — Remove a picture from the local library by its id. |
| `aphrodite_list_skills` | read | `{}` | List board skills — List the skills this person has turned on for the open board, followed by the other installed prompts. |
| `aphrodite_read_skill` | read | `{name, file?, start?, end?}` | Read a skill — Read an installed author’s Markdown for this board. |
| `aphrodite_export_files` | write | `{without_history?}` | Write the handoff zip to disk — Write the full handoff bundle (PROMPT.md, DESIGN.md, tokens.json, SCENE.json, rendered HTML and project.aphrodite.json) as a zip through the person's save dialog. |
| `aphrodite_create_board` | write | `{name, workspace_id?}` | Create a new board — Create a new empty board in the library and return its project_id and initial revision without switching the board the person currently has open. |
| `aphrodite_rename_board` | write | `{project_id?, name, reason, base_revision}` | Rename a board — Rename the currently open board, or any board in the library by `project_id`, recording the change in that board's ledger with your reason. |
| `aphrodite_archive_board` | write | `{project_id}` | Archive a board — Move a board to the archive by its `project_id`. |
| `aphrodite_restore_board` | write | `{project_id}` | Restore an archived board — Restore an archived board back to the active board list by its `project_id`. |
| `aphrodite_find` | read (needs allowed connection) | `{query?, scope?: "all"\|"boards"\|"pages"\|"text", project_id?, include_archived?, limit?, offset?}` | Find boards, pages and text on pages — Search across boards (name, brief, system), visible pages (name), and text on HTML or section pages, returning bounded matches and each board's project_id and current revision. |
| `aphrodite_get_screenshot` | read (needs allowed connection) | `{scale?: 1\|2}` | Screenshot the main app window — A PNG screenshot of the main Aphrodite window exactly as the person currently sees it (Home, editor, panels, open dialogs and zoom), captured via WebKit without screen-recording permission. |
<!-- generated:mcp-tools:end -->

## What it will not do

- **Approve a direction.** That is the person's decision and no tool here can make it.
- **Let itself in.** The open board is readable without asking; searching across boards (`aphrodite_find`), taking a window screenshot (`aphrodite_get_screenshot`), and editing need the person to open the door. An agent may *ask* — `aphrodite_request_connection` puts a dialog in the middle of their app with the agent's name on it (the name the client gave in `initialize` as `clientInfo.name`, else `mcp-client`), and they allow or decline with one click — but nothing here can open it unasked. One request stands at a time and a decline holds for a few minutes, so a prompt cannot become a nag.
- **Decide anything.** Permission is the app's judgement (`src/agent/authority.ts`), so the same request made with `curl` meets the same answer. Nothing here can be relaxed by a client.

## Checking it

```sh
node scripts/verify-mcp.mjs     # protocol, tool manifest, and a live call if the app is open
```

## Slash commands

The server also offers four prompts, which arrive in Claude Code as slash commands. A tool is what an
agent reaches for; a prompt is what you ask for by name.

| | What it does | Takes |
|---|---|---|
| `shape` | Turns a brief into a page, and stops before approving it | a brief |
| `handoff` | Reads the build contract and implements it, saying so when it is still a draft | where to build |
| `restyle` | Repaints the project with another design system and reports what actually changed | a system |
| `critique` | Says what is wrong with the open page, against the contract rather than taste | — |

Each one names the tools to use and, more usefully, where to stop: none of them can approve a
direction, because that is a click only a person makes.

## Command table

Generated from `src/agent/commands.mjs` (`node scripts/generate-agent-docs.mjs`). Every row in the app's command table, including person-only screen rows:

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
| `screen.ui` | `aphrodite_use_interface` · `POST /agent/ui` | edit | loopback, mcp | `{action: "command"\|"act", query?, name?, data?, reason?, base_revision?}` | Run a named interface action — Press one of the allowed interface actions (page, undo, redo, hub-open, select, zoom-fit) by name with action "act" and name; palette "command" calls are refused for agents. |
| `read.components` | `aphrodite_list_components` · `GET /agent/components` | read | loopback, mcp, inApp | `{}` | List the component vocabulary — The section catalogue: every component kind, with the variants and providers each one accepts. |
| `edit.apply` | `aphrodite_apply_edits` · `POST /agent/apply` | edit | loopback, mcp, inApp | `{ops?, page_id?, reason, base_revision, patch?}` | Change the design — Change the design with a list of operations that land together. |
| `screen.act` | `POST /agent/act` | edit | loopback | `{action, data?, reason?, base_revision?}` | Press one of the allowed interface actions by name (page, undo, redo, hub-open, select, zoom-fit); other controls are refused and edits use aphrodite_apply_edits |
| `screen.command` | `POST /agent/command` | edit | loopback | `{query, reason?, base_revision?}` | Refused for agents: press by name with act (page, undo, redo, hub-open, select, zoom-fit) and edit with aphrodite_apply_edits |
| `edit.text` | `POST /agent/edit` | edit | ui, loopback | `{field: "title"\|"text"\|"label"\|"eyebrow"\|"description", text, blockId, reason, base_revision}` | Edit a component’s words |
| `read.images` | `aphrodite_list_images` · `POST /agent/library` | read | loopback, mcp, inApp | `{scope?: "project"\|"global"}` | List the local picture library — The pictures the project can use — the fifty the app ships with (scope `sample`) and whatever is in the local folder — with the id to reference each one, its size and whether it belongs to this project or is shared across all of them. |
| `outside.image-import` | `aphrodite_add_image` · `POST /agent/library` | outside | ui, loopback, mcp, inApp | `{name, base64, scope?: "project"\|"global"}` | Add a picture to the library — Put an image into the local picture library so the design can use it. |
| `outside.image-delete` | `aphrodite_delete_image` · `POST /agent/library` | outside | ui, loopback, mcp | `{image_id, scope?: "project"\|"global"}` | Delete a picture from the library — Remove a picture from the local library by its id. |
| `read.references` | `aphrodite_list_references` · `GET /agent/references` | read | loopback, mcp, inApp | `{}` | List the reference archive — What this person has kept as reference — pictures, addresses, notes — with the tag, the source and who put each one there. |
| `read.taste` | `aphrodite_get_taste` · `GET /agent/taste` | read | loopback, mcp, inApp | `{}` | Read what the app has observed about their taste — The taste file: what this person keeps choosing, each line with a count and the evidence behind it. |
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
| `human.approve` | screen (person-only) | human | ui | `{}` | Approve the direction |
| `human.door` | screen (person-only) | human | ui | `{}` | Decide who may edit |
| `human.assembly-end` | screen (person-only) | human | ui | `{}` | End an assembly run |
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
| `edit.page-switch` | screen (agent press: `page`) | edit | ui | `{id, nav?: "fit"}` | Go to a page |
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
| `outside.vault` | screen | outside | ui | `{name?, text?}` | Open the project’s files, or write a document into them |
| `outside.open-elsewhere` | screen | outside | ui | `{id?}` | Open an address or a folder in another app |
| `outside.fonts` | screen | outside | ui | `{id}` | Install a free font |
| `outside.taste` | screen | outside | ui | `{consent?}` | Turn taste on or off, or forget it |
| `outside.update` | screen | outside | ui | `{}` | Install, open or skip an update |
| `outside.relaunch` | screen (person-only) | outside | ui | `{}` | Restart into the new version |
| `outside.disk-reload` | screen (person-only) | outside | ui | `{}` | Reload the saved copy from disk |
| `outside.assembly-run` | screen | outside | ui | `{intent?, model?}` | Start an assembly run or ask for its review |
| `chrome.home` | screen | chrome | ui | `{}` | Move around Home |
| `chrome.select` | screen (agent press: `select`) | chrome | ui | `{id}` | Select, pick a tool, or find a component |
| `chrome.zoom` | screen (agent press: `zoom-fit`) | chrome | ui | `{}` | Zoom and fit |
| `chrome.panels` | screen | chrome | ui | `{}` | Fold the panel, pin it or the card, change its view, or leave only the board |
| `chrome.request` | screen | chrome | ui | `{}` | The request bar: go to it and write in it |
| `chrome.view-only` | screen (person-only) | chrome | ui | `{}` | View only on this board, for the person's own hands |
| `chrome.card-tab` | screen | chrome | ui | `{}` | Properties or Code on the card |
| `chrome.dialogs` | screen | chrome | ui | `{}` | Open or close a dialog |
| `chrome.page-view` | screen | chrome | ui | `{}` | See a page on its own, or go back to the board |
| `chrome.catalog` | screen | chrome | ui | `{}` | Browse and compare components |
| `chrome.library` | screen | chrome | ui | `{}` | Browse pictures and references |
| `chrome.vault` | screen | chrome | ui | `{}` | Read a file from the project’s files |
| `chrome.theme-draft` | screen | chrome | ui | `{}` | Compare colour and font drafts |
| `chrome.language` | screen | chrome | ui | `{}` | Change the interface language |
| `chrome.onboarding` | screen | chrome | ui | `{}` | The welcome sheet and the tour |
<!-- generated:command-table:end -->

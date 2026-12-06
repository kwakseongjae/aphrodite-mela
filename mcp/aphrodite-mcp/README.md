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

| Tool | Reads / writes | For |
|---|---|---|
| `aphrodite_guide` | read | How to work with Aphrodite, and what is true right now — **start here** |
| `aphrodite_request_connection` | asks | Ask the person to let you edit; they answer with one click |
| `aphrodite_get_contract` | read | Pages, frames, components, the design system, and what the person has selected |
| `aphrodite_get_page_html` | read | An html page's document exactly as stored, a window at a time |
| `aphrodite_get_page_text` | read | The words of an html page, without its markup |
| `aphrodite_get_tokens` | read | The CSS variables the page is painted with |
| `aphrodite_list_components` | read | The kinds and variants available to add |
| `aphrodite_list_images` | read | The local picture library |
| `aphrodite_get_render` | read | A picture of the page as it will actually be seen, drawn off screen at the width you ask for |
| `aphrodite_get_changes` | read | Every change since a point — the person's own edits included — with who made it and why |
| `aphrodite_apply_edits` | write | Make an html page, replace it, or change one passage of it (and, on a section page made before html, add, update, move, delete components) — a whole change in one call, with a `reason` the person sees, against the `base_revision` you last read |
| `aphrodite_use_interface` | write | Run a palette entry with `action: "command"` and `query`, or a named control with `action: "act"`, `name` and optional `data`. Edit rows require `reason` and check an optional `base_revision`. |
| `aphrodite_add_image` | write | Put a picture in the library |
| `aphrodite_delete_image` | write, destructive | Remove one |
| `aphrodite_list_references` | read | Read the reference archive |
| `aphrodite_get_taste` | read | Read the taste profile when shared |
| `aphrodite_keep_reference` | write | Add a reference to the archive |
| `aphrodite_forget_reference` | write | Remove an archived reference |
| `aphrodite_set_design_system` | write | Change the design system with a reason |
| `aphrodite_export_contract` | read | Read the build contract documents as text |
| `aphrodite_export_files` | write | Write the handoff zip to disk (optional `without_history`) |
| `aphrodite_create_board` | write | Create a new board in the library |
| `aphrodite_rename_board` | write | Rename a board with a reason and `base_revision` |
| `aphrodite_archive_board` | write | Archive a board by `project_id` |
| `aphrodite_restore_board` | write | Restore an archived board by `project_id` |
| `aphrodite_find` | read | Find boards, pages and text on pages with bounded replies |
| `aphrodite_get_screenshot` | read | Capture the main desktop window as the person sees it (`scale`: 1 or 2) |

## What it will not do

- **Approve a direction.** That is the person's decision and no tool here can make it.
- **Let itself in.** Reading is always open; editing needs the person to open the door. An agent may *ask* — `aphrodite_request_connection` puts a dialog in the middle of their app with the agent's name on it (the name the client gave in `initialize` as `clientInfo.name`, else `mcp-client`), and they allow or decline with one click — but nothing here can open it unasked. One request stands at a time and a decline holds for a few minutes, so a prompt cannot become a nag.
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

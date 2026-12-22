# Quick start

Five minutes from a fresh download to a board with your agent's pages on it. The app uploads none of your work; an agent you connect reads the open board and sends what it reads to its model's company.

## 1 · Install

1. Download the DMG for your Mac from the [latest release](https://github.com/kwakseongjae/aphrodite-mela/releases/latest): `Aphrodite_<version>_aarch64.dmg` for Apple Silicon, `Aphrodite_<version>_x64.dmg` for Intel. macOS 13 or later.
2. Open the DMG and drag **Aphrodite** into **Applications**.
3. Launch from Launchpad or Spotlight. The app is signed with a Developer ID and notarized, so there is no Gatekeeper warning.

## 2 · First run

The first-run sheet asks one thing: English or 한국어. It follows your macOS language. **Get started** takes you to Home. You can change the language later from Home.

Where things live: projects and the per-project vault are under `~/Library/Application Support/studio.aphrodite.mela/`. Camera position, panel state and onboarding flags are per device.

## 3 · A first board in five minutes

| Step | Do | See |
|---|---|---|
| Make a board | Press **New board** on Home and name it | An empty board that says how to fill it |
| Connect | Open the conversation panel, press **Connect an agent**, and allow the agent when it asks | The conversation panel names who is connected and lists what it did |
| Ask | In your terminal, ask the agent to put two or three versions of a page on the board | Each page lands on the board as HTML, side by side |
| Compare | Press `P` to see one page on its own; `Esc` brings the board back | The page fills the window and runs as it would in a browser |
| Look closer | Press a page | The card shows its name, size and position; **Code** shows its HTML with one button that copies it |
| Export | Press **Export** | One page as an HTML file, or the board as a board file another Aphrodite opens |

**New page** (`F`) puts an empty HTML page of the size you choose on the board, for an agent to fill. Boards made of sections in an earlier version still open: change a block's words and pictures, move it, duplicate it or delete it.

## 4 · Connect your agent

Aphrodite ships an MCP server with no dependencies, so Claude Code or Codex can read the design and change it in place.

- **Claude Code, from this repository.** A `.mcp.json` is already here; approve it when prompted.
- **Anywhere else.** `claude mcp add --transport stdio aphrodite -- node /path/to/aphrodite-mela/mcp/aphrodite-mcp/index.mjs`
- **Codex.** `codex mcp add aphrodite -- node /path/to/aphrodite-mela/mcp/aphrodite-mcp/index.mjs`

Reading works whenever the app is open. Changing the design needs **Connected mode** — the switch in the home top row, which only you can turn on; an agent may ask for it and you allow with one click. Every edit is receipted, ⌘Z takes it back, and the permission is remembered until you disconnect it. All tools are listed in [aphrodite-mcp/README.md](../mcp/aphrodite-mcp/README.md).

## 5 · Shortcuts

| Keys | Action |
|---|---|
| `V` `H` `F` `P` | Select · Hand · New page · See this page on its own |
| ⌘K | Quick actions: find an action or a page |
| Space + drag · wheel · ⌘wheel | Pan · pan · zoom |
| ⇧1 · ⇧2 · ⌘0 | Zoom to fit · zoom to the selected page · 100% |
| ⌘\ | Fold or unfold the left panel |
| ⌘Z · ⇧⌘Z | Undo · redo |

## 6 · Troubleshooting

- **The download page offered an older version.** Reload; the landing pins the current release and only upgrades from GitHub's *latest* pointer. All builds are on the [releases page](https://github.com/kwakseongjae/aphrodite-mela/releases).
- **"Aphrodite can't be opened."** Only unsigned test builds trigger this. Released DMGs are notarized; if you built from source, right-click → Open once.
- **Intel Mac.** Use the `_x64.dmg`. Apple Silicon Macs should not need Rosetta.
- **Where is my project file?** Home → card menu (⋯ or right-click) → **Files** shows the vault path; **Export** saves the board as a file you can bring back from Home.

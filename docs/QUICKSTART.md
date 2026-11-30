# Quick start

Five minutes from a fresh download to an exported build contract. Everything here runs on your Mac; nothing is uploaded.

## 1 · Install

1. Download the DMG for your Mac from the [latest release](https://github.com/kwakseongjae/aphrodite-mela/releases/latest): `Aphrodite_<version>_aarch64.dmg` for Apple Silicon, `Aphrodite_<version>_x64.dmg` for Intel. macOS 13 or later.
2. Open the DMG and drag **Aphrodite** into **Applications**.
3. Launch from Launchpad or Spotlight. The app is signed with a Developer ID and notarized, so there is no Gatekeeper warning.

## 2 · First run

- **Language.** The welcome sheet follows your macOS language; switch between English and 한국어 at the top of it. The interface language and the *content* language of samples are separate (content language lives under the language menu → Content language…).
- **Sample or blank.** *Start with a sample project* opens a small lighting brand with a desktop frame and a mobile frame side by side. *Create a blank project* asks for a name and gives you one empty frame.
- **The tour.** The first time the editor opens, a few cards point at the tool rail on the left, 빠른 실행 (Quick actions) on that rail, a frame label and the agent connection, plus the card at the right when something is already picked (each card is shown only when what it points at is on screen). `Esc` skips it; ⌘K → *Show the editor tour again* replays it.

Where things live: projects and the per-project vault are under `~/Library/Application Support/studio.aphrodite.mela/`. Camera position, panel state and onboarding flags are per device.

## 3 · A first project in five minutes

| Step | Do | See |
|---|---|---|
| Reference | Press `R` → **Try a sample reference** → **Analyze reference** → **Compare 3 directions** → **Spread all three on the space** | Three proposal frames appear under your frame with dashed gold outlines |
| Decide | Click **Use this** on one proposal's label | The other two disappear; your frame takes that composition |
| Fill | Press `G`, submit the form, then **Apply draft** | Sample copy and images land in the frame; the status line says *Saved* |
| Edit | Click the hero, change the title in the inspector | The canvas updates as you type |
| Connect | Allow the named agent’s request | The connection mark counts their changes. Keep editing alongside them. |
| Handoff | Pick a block, open the card's **Code** tab; copy markup or page HTML | Read-only code view |
| Approve & export | Click **Approve direction**, then **Export** → **Download handoff .zip** | `PROMPT.md`, `DESIGN.md`, `tokens.json`, HTML with your images, project file |

## 4 · Connect your agent

Aphrodite ships an MCP server with no dependencies, so Claude Code or Codex can read the design and change it in place.

- **Claude Code, from this repository.** A `.mcp.json` is already here; approve it when prompted.
- **Anywhere else.** `claude mcp add --transport stdio aphrodite -- node /path/to/aphrodite-mela/mcp/aphrodite-mcp/index.mjs`
- **Codex.** `codex mcp add aphrodite -- node /path/to/aphrodite-mela/mcp/aphrodite-mcp/index.mjs`

Reading works whenever the app is open. Changing the design needs **Connected mode** — the switch in the home top row, which only you can turn on; an agent may ask for it and you allow with one click. Every edit is receipted, ⌘Z takes it back, and the permission is remembered until you disconnect it. The twenty tools are listed in [aphrodite-mcp/README.md](../mcp/aphrodite-mcp/README.md).

## 5 · Shortcuts

| Keys | Action |
|---|---|
| `V` `H` `A` `F` `R` `G` `P` | Select · Hand · Add component · New frame · Reference · Get Vibe · Preview |
| `1` `2` | Design · Dev |
| ⌘K or `/` | Quick actions: find an action, a component or a frame |
| Space + drag · wheel · ⌘wheel | Pan · pan · zoom |
| ⇧1 · ⇧2 · ⌘0 | Fit all frames · fit the current frame · 100% |
| ⌘\ | Hide or show both side panels |
| ⌘Z · ⇧⌘Z | Undo · redo |

## 6 · Troubleshooting

- **The download page offered an older version.** Reload; the landing pins the current release and only upgrades from GitHub's *latest* pointer. All builds are on the [releases page](https://github.com/kwakseongjae/aphrodite-mela/releases).
- **"Aphrodite can't be opened."** Only unsigned test builds trigger this. Released DMGs are notarized; if you built from source, right-click → Open once.
- **Intel Mac.** Use the `_x64.dmg`. Apple Silicon Macs should not need Rosetta.
- **Reset onboarding.** ⌘K → *Show the welcome sheet again* / *Show the editor tour again*.
- **Where is my project file?** Home → card menu (⋯ or right-click) → **Files** shows the vault path; **Export** bundles a `project.aphrodite.json` you can re-import from Home → **Import project**.

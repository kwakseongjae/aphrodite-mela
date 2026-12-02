# The skill book

Pressing Install takes a copy from the author's pinned commit into `~/.aphrodite/skills/<name>/`. An existing directory wins, including a personal folder with a different capitalization. Status shows its actual spelling. A folder with an invalid skill name stays unreadable. Installing, turning a skill on for a board, turning it off and removing it are personal decisions. A board can have three skills on. Other installed prompts remain available by name. Board choices live on this Mac. A failed save keeps the choice in the current window and returns an unsaved receipt.

A saved choice keeps its place if its folder disappears, is replaced, or fails a check. Board status and the agent list mark the choice as unreadable and give the reason. Fixing the original folder restores access. Turning the choice off frees its place. Choosing a replacement explicitly binds that board to the new folder. On APFS the copy identity combines the volume UUID, inode and directory creation time. Each read of a selected skill verifies this identity on the directory it opens.

The catalogue contains source metadata. Installation needs a verified 40-character commit and matching source paths, sizes and Git blob identities. Fetches use anonymous HTTPS requests to fixed GitHub hosts. A skill may contain 40 files, eight path components, 256 KiB per file and 1 MiB in total.

Aphrodite reads Markdown as text. It accepts licence and notice files and a small exception for `agents/*.yaml`. That YAML must parse as one `interface` mapping whose only fields are string-valued `display_name` and `short_description`. Invocation policy, scripts, hooks, tool grants, shell directives, links, escaping paths, colliding filenames and differing skill names receive a refusal naming the file. The catalogue includes author links and installation commands for repositories with scripts.

The accepted top-level `SKILL.md` header keys are `name`, `description`, `license`, `compatibility`, `metadata`, `argument-hint` and `disable-model-invocation`. This list is closed so a new consumer option needs review before a skill can use it. Write each field at the left margin with a plain key. Keep flow collections and quoted values on one line. Use an indented block for folded descriptions or nested metadata. If the YAML keys disagree with the physical field lines, the skill book refuses the header.

Each installed file keeps the author's bytes. The installer copies root notices at the pinned commit, including when the skill has its own licence. A skill without its own licence also receives the root licence file when one exists. For web-design-guidelines, the repository states MIT in its README and has no licence file. Its installation record and status carry that statement. Aphrodite supplies its design-contract note separately on every agent read, including subsequent parts of a long file.

A folder you create with a `SKILL.md` under `~/.aphrodite/skills/` appears as a personal skill. Aphrodite checks the entire folder again before returning any Markdown. Removal and install undo use Aphrodite's original per-file hashes. Review changed files before removing an edited copy. A new file belongs to you. Move it to a safe place first if you want Aphrodite to remove the rest.

To remove a skill by hand, open `~/.aphrodite/skills/` in Finder with **Go → Go to Folder**, then move that skill's folder to the Trash. The next status read reconciles the index. The index is `.aphrodite-skills.json`. Its recovery copy for each installation is an extended attribute bound to that directory's identity. When Time Machine restores the folder as a new directory, Aphrodite treats it as a personal skill (“mine”). You can remove that copy in Finder.

Status clears a temporary install folder only when its directory receipt matches. Temporary index files carry their own identity marker. An unmarked item, a copied marker, or an item that fails cleanup appears as a recovery row for inspection in Finder. Other skills remain available.

Aphrodite needs to open the home directory itself. If the last component of `HOME` is a symbolic link, opening the skill book returns the `home` refusal.

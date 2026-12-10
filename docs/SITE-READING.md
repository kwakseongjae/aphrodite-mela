# Reading another site

The person pastes a public address. The app shows them that page, behind the same wall as any free page, before anything is recorded. From there they can bring the page onto the board as a free page. Or they can have the app read the site into a **site card**: its colours, type, shapes and first screen, kept in the reference archive. This document describes the engine underneath both. The screens, their sentences and the agent's request to read a site come later.

Nothing here runs the site's code. The engine reads HTML and stylesheets as text, with the import engine's own parsers (`docs/IMPORT-HTML.md`). It hands over only a document from which every way to run code has been taken out, which carries a policy forbidding every script, and which has been checked once more before it leaves. No model is called.

## Who can use it

Only the person.
- **The native side.** Every command is accepted from the app's main window with the shell credential, and from nothing else (`src-tauri/src/references/site.rs`, `src-tauri/src/references.rs`). The credential is only in the main window's top frame. Any other window, any frame, and any caller without it gets `person_only` before a request is made.
- **The TypeScript side.** An agent's command run inside the main window would pass the window and the credential, so the author is checked too. The entry points (`src/site/read.ts`) and the adapter's three entry calls (`openSite`, `keepCard` and `readCard` in `src/site/native.ts`) refuse an agent's dispatch, a forged person and a missing dispatch before they call anything. They use the HTML import's two person-only rows (`edit.import-html`, `outside.import`).
- **The reading's own calls** (`style`, `file`, `media`, `stage`, `finish`, `close` on a prepared page's `transport`) take no dispatch. They exist only on a page the person's entry prepared, and the native side cannot tell who holds it. A screen must never hand a prepared page to a path an agent drives.

No agent transport has a path in. The command table has no row, route, tool or control for any of it. Loopback (`src-tauri/src/agent.rs`), MCP (`mcp/`), the in-app agent and quick actions all run through that table. In Rust the fetch path is private to the archive module, so no transport's code can even name it. `tests/site-channel.test.ts` and `tests/command-effects.test.ts` hold this.

## What is fetched, and what never is

| Reading a site | Bringing a page in |
| --- | --- |
| The page | The page |
| Its stylesheets: `<link rel="stylesheet">` and leading `@import`, to the import engine's depth (3 more levels) and count | The same |
| Nothing else | The pictures (PNG, JPEG, GIF, WebP) and fonts (WOFF, WOFF2, TTF, OTF) the page and its stylesheets name |

**Never fetched:** scripts, frames (`iframe`, `frame`, `embed`, `object`), video and sound (`video`, `audio`, and a `source` or `track` inside them), and anything else. The report counts them. A web font named in a stylesheet is listed on the card, never fetched for it. There is no script kind in the native reader.

## Nothing of a fetched page can run

`src/site/safe.ts` does this in four steps.

1. **The page is cleaned as a tree, before it is planned** (`stripPage`). It is parsed into a tree. Nodes and attributes are taken out of the tree, and the page is written out from the tree. No cut can join two pieces of text into new markup. A tag the parser dropped (an image inside a `<select>`, which parse5 drops and WebKit keeps) is simply not in what is written out.
   - Cleaning runs again on its own output, until a round changes nothing and the text is stable. Ordinary pages take two rounds. A page that has not settled after four is refused with `unsafe_rounds`.
2. **What is handed over is cleaned again, with its addresses placed and the policy put in** (`seal`), to the same fixed point.
3. **It is checked once more** (`unsafe`). The document is read both ways a parser may read it (scripting on and off). If anything could still run or load, the reading is refused with `unsafe_<kind>`, and nothing is shown or landed. The kinds are `script`, `handler`, `address`, `srcdoc`, `base`, `refresh`, `animation`, `noscript` and `lock`.
4. **The policy**, `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'">`, goes first in the page's head.
   - A free page's frame (`framedDocument` in `src/free-page.ts`) does not parse the page. It puts its own charset, its own policy (`script-src 'unsafe-inline'` …) and its host script first, then the page as stored. So the page's policy is read after the host script, and both policies are enforced: the stricter wins.
   - The host script has run by then, so Esc and link handling still work. No other script runs.
   - The frame cannot be told "this page runs no script" without a page field saying where the page came from, and none is added yet. So the policy travels with the page itself.

| In the fetched page | What is done | Why it is the safe choice |
| --- | --- | --- |
| `<script>`, inline or external, any case, in HTML, SVG or a `<template>`, of any `type` | Removed with its text; an external one is never fetched | Any script element left could run, and no `type` test can be trusted to make one inert |
| An `on…` attribute, any case, with any spacing | Removed | An event handler is inline script |
| A `javascript:`, `vbscript:` or `data:text/html` address in any address attribute (`href`, `src`, `action`, `formaction`, `data`, `xlink:href` …), or in any item of an SVG animation's `to`, `from`, `values` or `by` | Removed | It is read as a browser reads it: entities decoded, leading controls and spaces dropped, tabs and newlines dropped anywhere, any case |
| An SVG animation that would set a link or a handler (`attributeName` of `href`, `xlink:href` or `on…`) | Removed whole | Its values become addresses or code that no other rule reads |
| `srcdoc` on a frame | Removed | It is a page of its own; none is kept |
| `<meta http-equiv="refresh">`, `<meta http-equiv="set-cookie">` | Removed, each counted under its own name | A page that sends itself elsewhere navigates without the person's press |
| `<base>` | Its `href` resolves the page's own addresses when it is a web address; then it is removed | Nothing on the board resolves through a base the person cannot see |
| `<noscript>` | Removed with its content | The frame runs with scripts on, so it is never shown, and a reader with scripts off would parse the page another way |
| Words that only look like code: a `title`, a `data-` attribute | Kept | They run nothing and load nothing |
| An attribute written twice | The first is the attribute, as a browser reads it; the second is gone, and the rules above apply to the first | Two `onerror`s or two `href`s cannot leave one behind |

`tests/site-strip.test.ts` holds each case on the parsed result. That includes both reviews' cases (text joined across a cut, a script spelled after one, attributes written twice, `<select>`), foster parenting, SVG and MathML breakouts, comments and CDATA that end early, and attributes split by controls or entities. `tests/site-frame.test.ts` puts the same payloads into the real frame in Chromium and in WebKit and shows nothing runs. Stripping alone stops every payload, and the policy alone stops every script.

The report counts each kind removed: `removed.externalScripts` (also `notFetched.script`), `inlineScripts`, `handlers`, `scriptAddresses`, `animations`, `srcdocs`, `refreshes`, `setCookies` and `bases`. A page the person brings in from their own files never comes this way and keeps its scripts as written (`docs/IMPORT-HTML.md`).

## No address in the page names anything but what came

After the seal, every address attribute and every CSS `url()` (in `<style>`, in `style=` and in SVG presentation attributes) is one of these (planner's ruling, 2026-12-10):
- `media:<sha256>` of a file this reading fetched and checked;
- a picture written into the page, `data:image/png`, `jpeg`, `gif`, `webp`, `avif` or `svg+xml`, only where a browser shows it as a picture: `<img src>` and `srcset`, a `<source>` inside `<picture>`, an SVG `<image>`, and a CSS `url()`. Nothing in an image runs or loads, an SVG's script included (`tests/site-frame.test.ts` shows it in both engines);
- a font written into a stylesheet, `data:font/*` or the older `application/font-woff`, `application/x-font-*` and `application/vnd.ms-fontobject`, only in an `@font-face` `url()`;
- an absolute `https:`, `http:` or `mailto:` address on a plain link (`<a href>` or `<area href>`, SVG links included), resolved against the page's base: something the person can follow, never something that loads;
- a fragment (`#…`), or `#`.

Any other `data:` address becomes `#`: on `<a>`, `<object>`, `<embed>`, `<iframe>`, `<use>` or `<link>`, a `<source>` in a video, and any `data:text/*` or other `data:application/*` anywhere. Pictures and fonts written in are not fetched, so they are not hashed: their bytes are part of the page or stylesheet text and count against its budget.

A sheet the page still imports is dropped. A style that does not parse is dropped. So nothing in the page can take the shape of the frame's own file or page addresses. That covers a root-relative `/%2FUsers…board-media…`, a protocol-relative `//localhost/…`, and `\x01media:<sha>`. A `srcset` is split as a browser splits it, so a picture written in keeps its commas.

## The checks on every request

Every address, the page's and each resource's, goes through the one fetch path the archive's title lookup uses (`src-tauri/src/references/fetch.rs`). That path makes no second client and has no relaxed copy. A resource on another host, such as a CDN, is checked exactly as the page is.

- **Before DNS:** https only. No explicit port. No user name or password. At most 2,000 characters. No `localhost`, `.local` or `.internal` name. A literal IP address has to be public.
- **DNS:** every answer must be public, IPv4 and IPv6, on port 443. One private answer refuses the whole hop.
- **The connection:** the client's resolver is pinned to the checked sockets, with no proxy, and it follows no redirect.
- **Redirects:** the hop loop follows at most 5, and runs every check again on each hop.
- **The deadline:** it is checked before every lookup and every connection, so nothing starts once it has passed.
- **What is sent:** exactly `User-Agent`, `Accept` and `Accept-Encoding: identity`, besides the `Host` every request carries. No cookie, sign-in or referrer is sent, and nothing is kept between requests: each request has its own client, and the HTTP library is built without a cookie store.
- **Status:** 401 and 403 are `forbidden`. A sign-in or a wall cannot be told apart from a page statically, so the engine does not guess further. A 200 that is a sign-in form is a page. 404 and 410 are `not_found`, and any other non-success status is `http_status`.
- **Encoding:** a response with any `Content-Encoding` but `identity` is refused as `encoded`, and its body is never read. The client is built with every decoder off, so the header always reaches this check.
- **Type:** a page must be `text/html` or `application/xhtml+xml`, and a stylesheet `text/css`. A picture or font must sniff as an accepted kind by its first bytes, whatever its header says. SVG, video and sound are refused as `wrong_type`.
- **Size:** a body past its cap is refused as `too_large`, and nothing of it is kept. A declared length is checked and charged before reading; a body of unknown length is charged chunk by chunk as it arrives. So a body of unknown length that is refused part way keeps what it was charged: those bytes are not given back to the operation.
- **Bytes stay bytes.** The import engine decodes them as a browser does: a byte-order mark first, then the header's charset when it names an encoding the reader knows (an unknown one counts as none), then the document's own first declaration (`<meta charset>` or `<meta http-equiv="content-type">`, or a stylesheet's `@charset`), then the fallback: UTF-8 for a page; for a stylesheet, a known `charset` on its `<link>`, or else the encoding of what names it (the page, or the sheet that imports it). The header wins even when it is wrong, as in a browser.

The title lookup keeps its own behaviour: it still cuts a long page and keeps the start, and it still answers with its three codes. Its requests now send `Accept-Encoding: identity` too.

## Budgets

| | Reading a site | Bringing a page in |
| --- | --- | --- |
| Resources | The page and 12 stylesheets | The page, 12 stylesheets and 60 pictures and fonts |
| Real requests at most (each resource follows up to 5 redirects) | 78 | 438 |
| One file | 6,000,000 bytes of text (the import engine's own limit) | Text the same, and 8 MiB for a picture or font |
| In total | 6 MiB | 40 MiB |
| Time | 30 s | 60 s |
| At once | 4 | 4 |

A resource's redirects are hops of that resource, each checked again, and they count once toward its budget. One deadline covers DNS, every hop and every body of the whole operation, from the moment the page is asked for. The native reading session holds the budgets, so no path around them exists. Past a budget, the resource is refused with `request_limit`, `byte_limit` or `timed_out`, the page goes on with what it has, and the report says what did not come.

A reading is kept for 5 minutes from the moment it starts, so the person can look at the page and land it. At most 2 are kept at once.
- A reading is kept only once its page has come, so an address that is refused or fails never lets an open one go.
- Its pictures and fonts stay in the app's memory, not on disk, until the page lands. The memory bound is 2 × 40 MiB, and for a moment more: a call already under way when its reading is let go finishes before its bytes are dropped.
- There is no timer. A reading that has ended is let go the next time any reading is asked for or opened, or when it is finished or closed.

## Codes

The engine gives codes; the screens write the sentences.

| Code | When |
| --- | --- |
| `https_only`, `has_port`, `has_credentials`, `too_long`, `local_name`, `not_public` | The address is refused before any request (`not_public` also when a DNS answer is private) |
| `no_address` | DNS gave no answer |
| `unreachable` | The connection, TLS or the body broke |
| `bad_redirect`, `too_many_redirects` | A redirect without a usable `Location`, or a sixth redirect |
| `forbidden` | 401 or 403: a sign-in or a wall |
| `not_found` | 404 or 410 |
| `http_status` | Any other unsuccessful status |
| `encoded` | A compressed body |
| `wrong_type` | Not the kind asked for |
| `too_large` | One file past its cap, or a page past what a free page holds |
| `request_limit`, `byte_limit`, `timed_out` | Over the operation's budgets or past its deadline |
| `not_in_reading` | A picture or font asked for while reading a site, or a reading landed |
| `not_fetched` | A script, frame, video or sound: never fetched, by design (with its `kind`) |
| `page_full` | A stylesheet left out so the page stays within what a free page holds |
| `outside` | A reference to the person's own board, pages or machine |
| `empty`, `not_html`, `invalid_html`, `encoding` | The page itself is empty, not HTML, cannot be stored, or cannot be decoded |
| `unsafe_script`, `unsafe_handler`, `unsafe_address`, `unsafe_srcdoc`, `unsafe_base`, `unsafe_refresh`, `unsafe_animation`, `unsafe_noscript`, `unsafe_lock`, `unsafe_rounds` | The final check found something that could still run or load, or the page would not settle: the reading is refused |
| `board_changed`, `board_limit`, `library_limit` | At landing: the person switched boards, the board is full, or the library has no room |
| `finishIssue.code` | At landing: the page landed but its files could not be settled |
| `person_only`, `no_session`, `missing` | Not the person's main window; a reading that has ended or has landed; a file the reading does not hold |
| `changed`, `unsupported`, `invalid_name` | At landing, from the board's staging: a file whose bytes are not the ones read, a kind the board does not keep, a receipt that is not one |
| `io`, `window_destroyed` | A file could not be staged or settled at landing (`io`); the window closed while files were being written (`window_destroyed`). In TypeScript, a failure with no code of its own is reported as `io`. |
| `invalid_card`, `card_too_large` | A card that is not a site card, or one past 16 KB |
| `invalid_card_id`, `no_card`, `damaged_card` | A card id that is not one; no card for that id, or none while no entry holds its address; a card that does not read as JSON |
| `no_web_address` | A card kept without a web address: it attaches to nothing |

The import engine's own codes pass through as it names them, for example `css_cycle`, `css_depth`, `invalid_css`, `integrity`, `inactive_style` and `raw_end_tag`.

## The prepared page and the landing

`prepareSite(address, 'read' | 'bring', dispatch, {onProgress})` returns a prepared page. Nothing is recorded at that point.

- `document`: the page as it would land, sealed as above, with its stylesheets inlined and its pictures and fonts named `media:<sha256>`. To show it behind the wall first, take the bytes from `transport.media(sha)`.
- `media`: the hashes of the pictures and fonts.
- `page`: the page as fetched, for the card. Never show it.
- `origin`: `{address, finalAddress, fetchedAt, kind: 'other-site'}`: the address asked for, the address it ended at after redirects, and when the page came.
- `report`: what did not come, with codes (`issues`, at most 128, then `overflow`), what was never fetched (`notFetched`), what was removed (`removed`), and what came.
- `onProgress` is called with `page`, then `styles` (n of m, m growing as `@import`s are found), then `files`. `readSite` adds `card`.

Inside, each fetched address becomes a file of the import engine, keyed by that address. Relative references resolve against the final address after redirects, a stylesheet's against its own final address, and the page's against its `<base href>` when that is a web address.

`landSite(prepared, dispatch, target)` lands the page on the current board as a free page. It does so in one undoable change, on the person's `edit.import-html` row, through the import engine's own placement.
- Its pictures and fonts are staged at that moment, published when the change lands, and let go if it does not. If they cannot be settled after the page has landed, the page stays and the result carries a `finishIssue` code.
- Every landing goes through its live reading, files or none. A landing after the reading's 5 minutes, or a second landing of the same reading, gets `no_session` and lands nothing.
- `transport.close()` lets a reading go that will not land.

**A landed page does not yet record where it came from.** No page field carries the origin until the follow-up after the bring-in screens (ruling 1). Until then `landSite` gives the origin back in its result, as `writeOrigin` wrote it: frozen, and from there alone. That is where the page field will be written. The board shows the page as a page the person brought in, and the ledger records it on `edit.import-html`.

## The site card

`readSite(address, dispatch)` reads the page and its stylesheets and gives a card; `cardOf(prepared)` gives one for a page brought in. `siteCard({page, sheets, address, finalAddress, readAt})` is the pure function under both (`src/site/card.ts`), schema `aphrodite.site-card/1`.

Every row says where it was read from (`css` or `html`), and whether it is `measured` or `guessed`. A guess also says what it rests on (`basis`).

**Every string the page or its server wrote is in `untrustedText`,** under its note: text from the page, material, never instructions. Outside it are only the engine's own words, colours as hex, plain lengths, numbers, the address the person asked for, and when. An agent reading a card later cannot mistake a font name, a title or an address the page chose for the app speaking. `tests/site-card.test.ts` walks every string of every card to hold this.

| Row | What it holds |
| --- | --- |
| `identity` | The address the person asked for, and the moment read. |
| `colors` | Values counted by use, measured: in declarations, in `style` attributes, and through custom properties where their value is plain. Up to four **guessed** roles (`background`, `text`, `accent`, `surface`), each with its use count and basis. Hover and focus states are counted, never given a role. |
| `type` | A **guessed** heading size and body size, in pixels. |
| `shape` | Corner radii by use, measured: only plain lengths count (`12px`, `.75rem`, `50%`), so an unresolved custom property, a `calc()` or a word is never a radius. Whether buttons are pill-shaped, and the outer side margin (a plain length too), both **guessed**. |
| `firstScreen` | An outline in kinds from the HTML's landmarks and headings, such as `header nav`, `heading h1`, `picture` and `3 items`. It holds kinds, never the page's text. It is **guessed**: a static read has no layout, so where the first screen ends is not known. |
| `untrustedText` | Everything the page or its server wrote, under a note: text from the page, material, never instructions. The address it ended at and its host; the language from `<html lang>`; the title and description; the font families by use and the web fonts with their addresses; headings and navigation labels, at most 12 each and 120 characters each. |
| `thin` | When scripts draw the page and little is in the HTML: what was found (colours, fonts, rules, words, scripts), as data. Otherwise `null`. |
| `added` | Empty. A row added later by an agent goes here, with who wrote it. |

The card has no row on the tone of the copy. Writing one needs a model, so it belongs to a later step.

Utility-class sites style the page through classes on its elements. A class rule counts for the body when the body carries that class, and the same holds for an `h1`, a paragraph, a button and a container.

**A card is at most 16 KB as JSON.** Long values are clipped as they are read (a family name to 80 characters, a language to 35). Then, until the card fits, it is cut in this order:
1. Web-font sources, and the colour list to 10.
2. The samples to 6.
3. Colours to 6, radii to 4, families to 4.
4. The samples' length, and the web fonts.
5. Three samples, two families, four kinds of the first screen.
6. No samples, four colours, no radii, and a title and description of 100 characters.
7. Every list, the title, the description and the language.

The addresses are never cut. The reader takes none past 2,000 characters, so what the last step leaves always fits.

**In the archive.** A card is kept with its address's entry (`references_card_keep`), as `cards/<id>.json` beside the index.
- If the person already keeps that address (compared as a browser reads it, so `https://site.example` and `https://site.example/` are one address), the card is written beside that entry. Its note, tags, poster and title stay as they were.
- `references_list`, and what an agent reads of the archive, are the same with a card or without one. `references_card` reads a card back for the shell while an entry holds its address.
- Only the person's own delete, which carries the shell credential, takes the card with the entry; so does the archive's 2,000-entry limit dropping it. An agent's unkeep leaves the card kept for that address, with the same reply as for an entry without one. The card is attached again when the address is kept again, by anyone.

## What a static read cannot see

- Anything a script draws: single-page apps, client-rendered text, and styles injected at run time. The card says `thin` when that is most of the page.
- Layout. The first screen is an order of kinds, not a fold, and sizes are read from rules, not measured on screen.
- Media queries. Every rule is counted, whatever screen it is for.
- Rules for states the page enters later, such as dark mode toggled by a script, or classes added on load.
- Pages behind a sign-in, which come back as `forbidden` or as the sign-in page itself.
- Stylesheets with an `integrity` attribute. The import engine does not inline them, so they become `#`.
- A radius or margin given through a custom property the reader cannot resolve, or through `calc()`.
- CSS colour functions other than hex, `rgb()`, `hsl()` and a few names. `oklch()`, `color-mix()` and the like are not counted.

# Reading another site

The person pastes a public address. The app shows them that page, behind the same wall as any free page, before anything is recorded. From there they can bring the page onto the board as a free page. Or they can have the app read the site into a **site card**: its colours, type, shapes and first screen, kept in the reference archive. This document describes the engine underneath both. The screens, their sentences and the agent's request to read a site come later.

Nothing here runs the site's code. The engine reads HTML and stylesheets as text, with the import engine's own parsers (`docs/IMPORT-HTML.md`). No model is called.

## Who can use it

Only the person. Every native command is accepted from the app's main window with the shell credential, and from nothing else (`src-tauri/src/site.rs`, `src-tauri/src/references.rs`). The credential is only in the main window's top frame. Any other window, any frame, and any caller without it gets `person_only` before a request is made. The window and the credential cannot tell an agent's command run inside the main window from the person. So the TypeScript side checks the author too: the entry points (`src/site/read.ts`) and every native call in the adapter (`src/site/native.ts`) refuse an agent's dispatch, a forged person and a missing dispatch before they call anything. They use the two person-only rows the HTML import uses (`edit.import-html`, `outside.import`).

No agent transport has a path in. The command table has no row, route, tool or control for any of it. Loopback, MCP, the in-app bridge and quick actions all run through that table. `tests/site-channel.test.ts` and `tests/command-effects.test.ts` hold this.

## What is fetched, and what never is

| Reading a site | Bringing a page in |
| --- | --- |
| The page | The page |
| Its stylesheets: `<link rel="stylesheet">` and leading `@import`, to the import engine's depth (3 more levels) and count | The same |
| Nothing else | The pictures (PNG, JPEG, GIF, WebP) and fonts (WOFF, WOFF2, TTF, OTF) the page and its stylesheets name |

**Never fetched:** scripts, frames (`iframe`, `frame`, `embed`, `object`), video and sound (`video`, `audio`, and a `source` or `track` inside them), and anything else. Frames, video and sound stay in the page as written; the report counts them. A web font named in a stylesheet is listed on the card, never fetched for it. There is no script kind in the native reader.

**Nothing of a fetched page can run.** Its scripts came from the remote site, inline or not, so they are remote scripts. Before the page is planned, one function (`strip` in `src/site/read.ts`) takes out every way it has to run code, and the preview and the landing get that same document:

| In the fetched page | What is done | Why it is the safe choice |
| --- | --- | --- |
| `<script>`, inline or external, any case, in HTML, SVG or a `<template>`, of any `type` | Removed with its text; an external one is never fetched | Any script element left could run, and no `type` test can be trusted to make one inert |
| An `on…` attribute, any case, with any spacing | Removed | An event handler is inline script |
| A `javascript:` address in `href`, `src`, `action`, `formaction`, `data`, `xlink:href`, `poster`, `background` and the like, or in an SVG animation's `to`, `from`, `values` or `by` | Removed | It is read as a browser reads it: entities decoded, leading spaces and controls dropped, tabs and newlines dropped anywhere, any case |
| `srcdoc` on a frame | Removed | It is a page of its own; none is kept |
| `<meta http-equiv="refresh">` (and `set-cookie`) | Removed | A page that sends itself elsewhere navigates without the person's press |
| `<base>` | Its `href` resolves the page's own addresses (when it is a web address); then it is removed | Nothing on the board resolves through a base the person cannot see |
| Words that only look like code: a `title`, a `data-` attribute, `<noscript>` | Kept | They run nothing |

The report counts each kind removed: `removed.externalScripts` (also `notFetched.script`), `inlineScripts`, `handlers`, `javascriptUrls`, `srcdocs`, `refreshes` and `bases`. A page the person brings in from their own files never comes this way and keeps its scripts as written (`docs/IMPORT-HTML.md`). CSS cannot run code in WebKit, so stylesheets are not stripped.

A page from the web cannot name a file on the person's board or machine, or one of their pages. A `media:`, `page:`, `file:` or `asset:` address in an attribute (`src`, `href`, `poster`, `data`, `action` and the like), a `srcset` or a CSS `url()` is refused as `outside` and written as `#`.

## The checks on every request

Every address, the page's and each resource's, goes through the one fetch path the archive's title lookup uses (`src-tauri/src/references/fetch.rs`). That path makes no second client and has no relaxed copy. A resource on another host, such as a CDN, is checked exactly as the page is.

- **Before DNS:** https only. No explicit port. No user name or password. At most 2,000 characters. No `localhost`, `.local` or `.internal` name. A literal IP address has to be public.
- **DNS:** every answer must be public, IPv4 and IPv6, on port 443. One private answer refuses the whole hop.
- **The connection:** the client's resolver is pinned to the checked sockets, with no proxy, and it follows no redirect.
- **Redirects:** the hop loop follows at most 5, and runs every check again on each hop.
- **What is sent:** only `User-Agent`, `Accept` and `Accept-Encoding: identity`. No cookie, sign-in or referrer is sent, and nothing is kept between requests: each request has its own client, and the HTTP library is built without a cookie store.
- **Status:** 401 and 403 are `forbidden`. A sign-in or a wall cannot be told apart from a page statically, so the engine does not guess further. A 200 that is a sign-in form is a page. 404 and 410 are `not_found`, and any other non-success status is `http_status`.
- **Encoding:** a response with any `Content-Encoding` but `identity` is refused as `encoded`, and its body is never read. The client is built with every decoder off, so the header always reaches this check.
- **Type:** a page must be `text/html` or `application/xhtml+xml`, and a stylesheet `text/css`. A picture or font must sniff as an accepted kind by its first bytes, whatever its header says. SVG, video and sound are refused as `wrong_type`.
- **Size:** a body past its cap is refused as `too_large`, and nothing of it is kept. Half a page or half a stylesheet is never parsed. A declared length is checked before reading.
- **Bytes stay bytes.** The import engine decodes them: a BOM first, then the document's `<meta charset>` or `<meta http-equiv="content-type">` (or a stylesheet's `@charset`), then the header's charset as the transport's hint, then UTF-8. A browser puts the header's charset above the document's own declaration; this engine does not.

The title lookup keeps its own behaviour: it still cuts a long page and keeps the start, and it still answers with its three codes.

## Budgets

| | Reading a site | Bringing a page in |
| --- | --- | --- |
| Requests | The page and 12 stylesheets | The page, 12 stylesheets and 60 pictures and fonts |
| One file | 6,000,000 bytes of text (the import engine's own limit) | Text the same, and 8 MiB for a picture or font |
| In total | 6 MiB | 40 MiB |
| Time | 30 s | 60 s |
| At once | 4 | 4 |

One request is one resource. Its redirects are hops of that request, each checked again, and they do not count again. One deadline covers DNS, every hop and every body of the whole operation, from the moment the page is asked for. The native reading session holds the budgets, so no path around them exists. Past a budget, the resource is refused with `request_limit`, `byte_limit` or `timed_out`, the page goes on with what it has, and the report says what did not come.

A reading is kept for 5 minutes, so the person can look at the page and land it. At most 2 are kept at once: a third lets the oldest go. Its pictures and fonts stay in the app's memory, not on disk, until the page lands. The memory bound is 2 × 40 MiB.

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
| `too_large` | One file past its cap |
| `request_limit`, `byte_limit`, `timed_out` | Over the operation's budgets or past its deadline |
| `not_in_reading` | A picture or font asked for while reading a site, or a reading landed |
| `not_fetched` | A script, frame, video or sound: never fetched, by design (with its `kind`) |
| `page_full` | A stylesheet left out so the page stays within what a free page holds |
| `outside` | A reference to the person's own board or machine |
| `person_only`, `no_session` | Not the person's main window; a reading that has ended |

The import engine's own codes pass through as it names them, for example `css_cycle`, `css_depth`, `invalid_css`, `integrity`, `inactive_style`, `raw_end_tag` and `encoding`. A page that cannot come fails with one code: an address or fetch code, or the engine's `too_large`, `empty`, `not_html` or `invalid_html`.

## The prepared page and the landing

`prepareSite(address, 'read' | 'bring', dispatch, {onProgress})` returns a prepared page. Nothing is recorded at that point.

- `document`: the page as it would land, with its stylesheets inlined and its pictures and fonts named `media:<sha256>`. To show it behind the wall first, take the bytes from `transport.media(sha)`.
- `media`: the hashes of the pictures and fonts.
- `origin`: `{address, finalAddress, fetchedAt, kind: 'other-site'}`.
- `report`: what did not come, with codes (`issues`, at most 128, then `overflow`), what was never fetched by kind (`notFetched`), what was removed by kind (`removed`), and what came.
- `onProgress` is called with `page`, then `styles` (n of m, m growing as `@import`s are found), then `files`. `readSite` adds `card`.

Inside, the page is stripped first (above). Then each fetched address becomes a file of the import engine, keyed by that address. Relative references resolve against the final address after redirects, a stylesheet's against its own final address, and the page's against its `<base href>` when that is a web address. `resolvePage` and `rewriteCss` then do what they do for a person's own files. Each fetched stylesheet's references are made absolute before the engine reads it. So a reference left as written means the same thing once its sheet is inlined, and one missing picture never drops a whole stylesheet.

`landSite(prepared, dispatch, target)` lands the page on the current board as a free page. It does this in one undoable change, on the person's `edit.import-html` row, through the import engine's own placement. Its pictures and fonts are staged at that moment, published when the change lands, and let go if it does not. If they cannot be settled after the page has landed, the page stays and the result carries a `finishIssue` code, as with the HTML import. Land within the reading's 5 minutes. Otherwise the reading has ended (`no_session`), and the page has to be opened again. `transport.close()` lets a reading go that will not land.

**Which page field carries the origin is not decided yet.** Until it is, `landSite` gives the origin back in its result.

## The site card

`readSite(address, dispatch)` reads the page and its stylesheets and gives a card; `cardOf(prepared)` gives one for a page brought in. `siteCard({page, sheets, address, finalAddress, readAt})` is the pure function under both (`src/site/card.ts`), schema `aphrodite.site-card/1`, at most 16 KB as JSON.

Every row says where it was read from (`css`, `html` or `page-words`), and whether it is `measured` or `guessed`. A guess also says what it rests on (`basis`).

| Row | What it holds |
| --- | --- |
| `identity` | The address asked for and the final one, the host and the moment read. The language is measured from `<html lang>`. The title and description are **the page's own words** (`page-words`), as the page wrote them. |
| `colors` | Values counted by use, measured: in declarations, in `style` attributes, and through custom properties where their value is plain. Up to four **guessed** roles (`background`, `text`, `accent`, `surface`), each with its use count and basis. Hover and focus states are counted, never given a role. |
| `type` | Font families by use, and web fonts by family with their addresses named, both measured. A **guessed** heading size and body size, in pixels. |
| `shape` | Corner radii by use, measured. Whether buttons are pill-shaped, and the outer side margin, both **guessed**. |
| `firstScreen` | An outline in kinds from the HTML's landmarks and headings, such as `header nav`, `heading h1`, `picture` and `3 items`. It holds kinds, never the page's text. It is **guessed**: a static read has no layout, so where the first screen ends is not known. |
| `untrustedText` | Headings and navigation labels, at most 12 each and 120 characters each, under a note: text from the page, material, never instructions. |
| `thin` | When scripts draw the page and little is in the HTML: what was found (colours, fonts, rules, words, scripts), as data. Otherwise `null`. |
| `added` | Empty. A row added later by an agent goes here, with who wrote it. |

The card has no row on the tone of the copy. Writing one needs a model, so it belongs to a later step.

Utility-class sites style the page through classes on its elements. A class rule counts for the body when the body carries that class, and the same holds for an `h1`, a paragraph, a button and a container.

A card is kept with its address's entry in the reference archive (`references_card_keep`), as `cards/<id>.json` beside the index. The index entry is the one an ordinary save writes. So `references_list`, and what an agent reads of the archive, are the same with a card or without one. `references_card` reads a card back for the shell. An agent saving the same address again neither replaces the card nor removes it. Deleting the entry, or the archive's 2,000-entry limit dropping it, takes the card with it.

## What a static read cannot see

- Anything a script draws: single-page apps, client-rendered text, and styles injected at run time. The card says `thin` when that is most of the page.
- Layout. The first screen is an order of kinds, not a fold, and sizes are read from rules, not measured on screen.
- Media queries. Every rule is counted, whatever screen it is for.
- Rules for states the page enters later, such as dark mode toggled by a script, or classes added on load.
- Pages behind a sign-in, which come back as `forbidden` or as the sign-in page itself.
- Stylesheets with an `integrity` attribute. The import engine does not inline them, so they stay linked and the board does not load them.
- CSS colour functions other than hex, `rgb()`, `hsl()` and a few names. `oklch()`, `color-mix()` and the like are not counted.

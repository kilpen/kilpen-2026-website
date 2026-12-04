# Direction B: Schematic

## The idea

KilPen already owns a drawing language: the circuit traces on the wrapped Cybertruck and the stencil
texture of the wordmark. Direction B treats every page as a sheet from a well-kept engineering set. One
maroon trace runs down the left of every page, from the header to a ground symbol above the footer;
sections tap off it with a 45° elbow and a pad, the way components hang off a bus. Behind it sits a faint
12-column construction grid that the layout actually snaps to. The footer is the sheet's title block.
Photos are "figures" with crop marks and a caption; the Cybertruck photo carries lettered callouts and a
key. The copy stays warm and plain; the exactness is in the drawing, not the vocabulary.

What it is not: no neon, no terminal prompts, no fake uptime numbers, no dashboard tiles.

## Type

| Role | Face | Why |
|---|---|---|
| Headlines | **Sofia Sans Condensed** (variable, 600–700) | A DIN-descended condensed grotesk. DIN 1451 began as the lettering standard for German engineering drawings and signage, so the heritage is literal, but Sofia Sans has rounder, friendlier terminals than DIN: precise without being cold. Condensed lets a long, plain headline ("Information Technology with Aloha") run very large in few lines. |
| Body, UI | **Sofia Sans** (variable + italic) | Same skeleton at normal width; reads calmly at 17–18 px, good numerals for a datasheet. One family in two widths gives contrast without a second voice. |
| Labels, references, code | **Martian Mono** (variable) | A wide, sturdy mono with flat-sided rounds and real personality at 11–12 px. Its width contrasts with the condensed headlines (tall/narrow against short/wide), which is the whole pairing. Used only where a drawing would letter something: figure captions, addresses, dates, key-value specs, code. |

All three are SIL OFL 1.1, self-hosted as latin-subset variable woff2 in `static/fonts/` (from Fontsource
5.3.0), about 147 KB in total. Licence texts are alongside. Not used: Space Grotesk, JetBrains Mono, IBM
Plex, DM Sans, Fraunces, Inter and friends.

Mono labels are **lower case**, never tracked-out capitals: quieter, and a little island-relaxed.

Scale (rem, 17 px body): mono 0.6875 / 0.75 · small 0.875 · body 1.0625 · lead 1.3125 · h4 1.25 ·
h3 1.75 · h2 clamp(2.1 → 3.4) · page h1 clamp(2.9 → 5.6) · home h1 clamp(3.4 → 9). Body measure is capped
at 68ch.

## Colour tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | `#F3F4F0` drafting film | `#17191A` graphite | page |
| `--paper-2` | `#E8EAE4` | `#1F2224` | bands, table heads |
| `--ink` | `#1C1E20` | `#ECEDE8` | text |
| `--ink-2` | `#45484A` | `#C3C6C2` | secondary text (wordmark grey) |
| `--ink-3` | `#63666A` | `#9FA3A0` | labels |
| `--line` | ink @ 18% | ink @ 20% | hairlines |
| `--grid` | ink @ 5.5% | ink @ 5% | construction grid |
| `--signal` | `#8C1D24` | `#A8262C` | maroon fills: buttons, pads |
| `--signal-ink` | `#8C1D24` | `#F0959A` | maroon as text/links |
| `--trace` | `#AE2A2E` | `#C4474B` | the trace line (logo red) |
| `--ok` / `--warn` / `--bad` | `#2F7D4A` / `#D9920F` / `#D2382B` | lighter | status lamps only |

The footer is always graphite, in both modes.

**Status lamps** (green / amber / red) come straight from the service-status board in the IT Ops photo.
They are used only where there is a real state: the review strip (amber: preview), the disabled form
(amber), notices (tip = green, warning = amber), "message sent" (green), "message failed" and 404 (red).
Never as bullets, never as decoration.

## Grid and spacing

- Wrap 1320 px max; 12 columns, 24 px gutter (4 columns under 760 px). The grid is drawn: hairlines down
  the gutter centres, fixed behind the content.
- Column 1 is the **rail**: the trace runs down its left edge, and content starts at column 2. On phones
  the rail sits in the left page margin (16 px in) and content starts 40 px in.
- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 72, 112, 160 px. Section rhythm is deliberately uneven.
- Corners: 0, with 45° chamfers (buttons, figure tags) echoing the trace bends. No shadows.

## The motif, piece by piece

- **Trace + taps**: `main::before` draws the rail; `.tap` on a heading draws elbow, run and pad.
- **Ground**: the rail ends in a ground symbol before the footer.
- **Figures**: `fig` partial: crop marks, mono caption, Hugo-resized webp `srcset`.
- **Callouts**: `data/callouts.yaml` maps an image to lettered pins (label + note), alt text and caption; `partials/spread.html` draws the wide figure with the key set as a drawing legend (fig. no. / key header, ruled rows). Used on home and about.
- **Title block** (reworked 2026-12-04 so it reads as intended, not as stray table lines): the footer is a drawing sheet: a heavy outer border with zone margins (1–6 across, A–C down, with ticks), a ruled inner frame, and a two-row title block at the foot (TITLE, DWG NO. = KP-#### hashed from the page URL, REV = build date; SHEET = page name, DRAWN AT, SCALE NTS, ©) with uppercase mono field labels. Classes are `.dwg*` (`.sheet` is the inner-page head).
- **Addresses as reference numbers**: each service row is labelled with its real URL path.
- **Open circuit**: the 404 page shows the trace with an open switch.

## Banned patterns and how each is avoided

- Centred hero over a photo: the home hero is left-set type on paper beside the team photo (columns 7 to 12, bleeding off the right edge), with the trace bus underneath; nothing is centred and no photo is darkened.
  uncovered photo that bleeds off the right edge.
- Gradients, glass, glows: none. Flat paper, ink, one maroon.
- Three identical icon cards: services are three ruled rows on the bus, each with its address, real
  bullets and a photo. No icons.
- Decorative icons / emoji: none. The only glyph icons are the secure-contact channel marks, and each
  has a text label.
- Default fonts: see above.
- Pills, big radii, shadows: square corners with chamfers, hairlines, no shadows.
- Fake proof: no logo strips or numbers. The bus pads hold only facts from the site's own copy. Testimonials render only when `sections/testimonial.md` has `enable: true`, as plain ruled rows with a mono source line (no avatars, stars, cards or carousel).
  copy (Honolulu, 2016, veteran-founded, family-owned).
- Everything centred / same rhythm / zig-zag blocks: left-aligned on an asymmetric grid; sections differ
  in structure (type, table rows, annotated figure, log).
- Scroll fade-ups: no scroll animation at all. Motion is limited to hover/focus state changes.

## Accessibility and performance notes

- Contrast checked for body, labels and links in both modes; focus is a 2 px ink outline with offset.
- Skip link, landmarks, `aria-current`, keyboard-operable menus and tabs, `prefers-reduced-motion`.
- Theme toggle (auto / light / dark) stored in `localStorage`; defaults to the system setting.
- CSS and JS are single files through Hugo Pipes; no external requests on the review site (analytics and
  Turnstile are skipped while `params.noindex` is on / the form is disabled).

## URLs under the subpath (read before touching links)

`hugo.toml` sets `relativeURLs = true` with a subpath `baseURL`. Hugo then rewrites every root-relative URL
to a page-relative one, but assumes it does not include the base path; `relURL` and `.RelPermalink` do
include it, so `/b/blog/` would become `../b/blog/` (= `/b/b/blog/`). Every site URL in this theme therefore
goes through `partials/rel.html`, which strips the base path first. At a root `baseURL` it is a no-op. If
`relativeURLs` is ever turned off while the site still lives in a subpath, remove the strip in that one
partial. The 404 page carries a host-free `<base href="/b/">` built from the baseURL path (see Round 3), so it works at any depth on any host.

## Round 2 (after the design review, 2026-12-03)
The review said the idea was right but turned down too far. What changed:
- **The bus (the one bold moment)**: under the home H1 the rail fans out into five traces of different weights,
  taken from the truck wrap. The heavy one climbs 45° to a via on the hero photo's corner; the other four peel
  off to ring pads at columns 2, 5, 8 and 11, each carrying one fact (based / since / works with / where).
  It replaces the floating spec table. Inner pages keep the single rail. Below 68rem it becomes four taps off
  the rail. Built from CSS background lines (lengths in `--stub` units) plus small inline SVG peels in
  `currentColor`, so it follows the theme.
- **First screen**: H1, line and buttons in columns 2 to 6; photo at the top right, as tall as the text block.
- **Cybertruck spread** straight after the hero: 3:2 window on the square source (it is only 1024 px, so a
  21:9 full-bleed crop would upscale and lose the mountains), pins a to e: Christopher F., Elmer, Koa, the
  truck, the Ko’olau range. The closing "Ready to talk" is now a small two-column text block.
- **Service pages**: the service photo as fig. 1 with a caption (`data/figures.yaml`), runs of "bold line +
  list" turned into a three-column ruled parts list (regex in `_default/single.html`), sticky contents + CTA.
- **Posts**: sticky "on this page" in columns 2 to 3 for posts of 6 min or more with 3+ sections; header art
  cropped 9:4, capped at 22.5rem, with crop marks. In lists the neon art is small, framed and in full colour,
  duotone (ink + maroon) on hover.
- **Code**: `_markup/render-codeblock.html` asks Chroma for classes (site config has `noClasses = true`, which
  the theme can't change); palette tokens `--code-k/-s/-n` on `--paper-2`, comments in `--ink-3` (4.76:1 light,
  6.26:1 dark), all in Martian Mono.
- **People**: portraits sit in a chamfered square plate with crop marks (the source PNGs are circular
  cut-outs, so the face itself stays round); author page has a spec block (name, role, reach); Session ID is
  set in 6-character groups (spans, so it still copies as one string); SimpleX glyph is a speech bubble.
- **Names**: `data/names.yaml` + `partials/name.html` show "Christopher F." wherever the content says
  "Christopher" (title, H1, bylines, alt text, footer).
- **Small fixes**: no `<base>` on 404; sub-menus close on focus-out, outside click and Escape; logos load
  eagerly; no lone "home" breadcrumb; no chevron on buttons; real captions for fig. 2 to 4; "Learn More"
  became "<page> in detail"; on mobile the service title comes before its figure; dark mode link colour
  `#e9868a` (6.9:1), footer on `#0d0e0f` with a trace-coloured top rule.

## Round 3 (final polish, 2026-12-03)
- **Author page**: no name row (the H1 says it); the secure-channel chips are gone from the person page (they stay
  on the people list card) and one row links down to the Secure contact table; a body shorter than 12 words is
  hidden when a description exists, since it only repeats the role.
- **Blog thumbnails**: full colour at rest; on hover (or focus) they switch to the lifted duotone (`grayscale + contrast(.7) + brightness(1.75)`, maroon laid over with `mix-blend-mode: color`). Inverted 2026-12-04 at Christopher F.'s request.
- **Post header crop**: 9:4 anchored to `Top`; a post can set `image_anchor` in front matter (any Hugo anchor).
- **"On this page"**: the section being read gets `aria-current`, bold ink and a trace tick (small
  IntersectionObserver in `site.js`), on posts and service pages.
- **404**: `<base href="/b/">` taken from the baseURL path with no host; written with `&#47;` so Hugo's
  relativeURLs pass leaves it alone. Checked at `/b/x/y/z/`: styled, logo and links resolve. The skip link
  points at `404.html#main` because of the base.
- Testimonials unchanged: still gated by `enable`; the owner decides.

## Checked

`./build.sh b` builds with no errors or warnings; `python3 tools/linkcheck.py public b` reports 0 bad of 5210.
axe (WCAG 2.2 AA tags) reports 0 violations on home (light and dark), about, person, blog list, post, service
and 404. CSS 43 KB, JS 2.7 KB, four font files 147 KB (uncompressed). Screenshots are in `screens/`
(1440x900 and 390x844 viewports, full page, plus the home first screen and the dark home page).

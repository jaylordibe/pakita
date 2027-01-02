---
name: Pakita Desktop
description: The operator's console for a worship service — dark, quiet, and lit by the brand only where it matters.
colors:
  brand-violet: '#7a4dff'
  brand-indigo: '#4d62ff'
  brand-cyan: '#22d3ee'
  bg: '#0b0a18'
  canvas: '#100f22'
  surface: '#17162e'
  surface-raised: '#1e1c3a'
  surface-hover: '#262448'
  field: '#0c0b1d'
  border: '#29274d'
  border-strong: '#3b3870'
  text: '#eeedff'
  text-muted: '#a6a3cc'
  text-faint: '#8582ad'
  accent: '#8b6cff'
  accent-hover: '#9d84ff'
  accent-soft: 'rgb(139 108 255 / 0.16)'
  accent-softer: 'rgb(139 108 255 / 0.08)'
  focus: '#a993ff'
  live: '#ff5a6e'
  live-solid: '#d92d45'
  live-soft: 'rgb(255 90 110 / 0.14)'
  success: '#3ddc97'
  success-soft: 'rgb(61 220 151 / 0.13)'
  warning: '#ffbe5c'
  warning-soft: 'rgb(255 190 92 / 0.13)'
  danger: '#ff7686'
  danger-soft: 'rgb(255 118 134 / 0.12)'
  section-verse: '#2f5fd6'
  section-chorus: '#0d7f73'
  section-bridge: '#b0398f'
  section-intro: '#8a5a00'
  section-other: '#4b4878'
typography:
  wordmark:
    fontFamily: 'Nunito, Inter, system-ui, sans-serif'
    fontSize: '1.25rem'
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: '-0.01em'
  headline:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '1.5rem'
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: '-0.022em'
  title:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '1.3rem'
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: '-0.018em'
  subtitle:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '0.95rem'
    fontWeight: 600
    letterSpacing: '-0.006em'
  body:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '0.78rem'
    fontWeight: 500
rounded:
  radius-sm: '6px'
  radius: '9px'
  radius-lg: '14px'
spacing:
  control-height: '2rem'
  control-sm: '1.75rem'
  control-xs: '1.45rem'
  gap: '0.5rem'
  list-gutter: '0.85rem'
  content-gutter: '2rem'
components:
  button:
    backgroundColor: '{colors.surface-raised}'
    textColor: '{colors.text}'
    rounded: '{rounded.radius}'
    height: '{spacing.control-height}'
    padding: '0 0.85rem'
  button-hover:
    backgroundColor: '{colors.surface-hover}'
  button-primary:
    backgroundColor: '{colors.brand-violet}'
    textColor: '#ffffff'
    rounded: '{rounded.radius}'
    height: '{spacing.control-height}'
  button-on-air:
    backgroundColor: '{colors.live-solid}'
    textColor: '#ffffff'
    rounded: '{rounded.radius}'
  button-ghost:
    backgroundColor: 'transparent'
    textColor: '{colors.text-muted}'
  input:
    backgroundColor: '{colors.field}'
    textColor: '{colors.text}'
    rounded: '{rounded.radius}'
    height: '{spacing.control-height}'
    padding: '0 0.7rem'
  list-item-selected:
    backgroundColor: '{colors.accent-soft}'
    textColor: '{colors.text}'
    rounded: '{rounded.radius}'
    padding: '0.55rem 0.7rem'
  mode-button:
    textColor: '{colors.text-muted}'
    rounded: '{rounded.radius}'
    height: '2.7rem'
  slide-band-verse:
    backgroundColor: '{colors.section-verse}'
    textColor: '#ffffff'
    height: '1.55rem'
    padding: '0 0.55rem'
  slide-band-chorus:
    backgroundColor: '{colors.section-chorus}'
    textColor: '#ffffff'
    height: '1.55rem'
    padding: '0 0.55rem'
  live-column:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text}'
    width: '21rem'
    padding: '0 0.85rem 0.85rem'
  badge:
    backgroundColor: '{colors.accent-soft}'
    textColor: '#c9bcff'
    rounded: '999px'
---

# Design System: Pakita Desktop

<!--
  The source of truth is src/renderer/src/style.css (its :root tokens and
  shared controls). The colours and radii above are checked against it by
  scripts/design-tokens.spec.ts, so a change to one without the other fails
  `pnpm test`. Change the CSS first, then this file.
-->

## Overview

**Creative North Star: "The Booth by Stage Light"**

Pakita's operator sits in a dim booth at the back of the sanctuary, beside a projector, during a live service. The interface is the dark booth: indigo-black surfaces, quiet text, nothing that glows for its own sake. The brand's stage light — the violet → indigo → cyan of the mark (`src/renderer/src/assets/pakita-mark.png`) — falls only on what the operator must act on: the current selection, the next action, and the on-air state.

The feel is calm and precise. Surfaces are flat and closely stepped; alignment is exact; density is that of a desktop tool, not a web page. One sans family carries the whole interface. The only expressive moments are the brand mark and wordmark, the stage-light glow behind the sign-in card, and the live column when something is on screen.

The projector output is not part of this system: it is drawn in each church's styles and each slide's own (`src/shared/theme-look.ts`).

**Key Characteristics:**

- Dark-only, indigo-tinted neutrals; never neutral grey.
- Colour is spent on selection, the primary action and the live state — nothing else.
- A top bar of modes; the Show workspace (library over playlist beside the slide grid) for running a service; and a live column that is always present.
- Hand-drawn line icons on one 24-unit grid with a 1.75 stroke.
- State transitions of 120–240 ms on an exponential ease-out; no entrance choreography inside the app.

## Colors

Indigo-black surfaces stepped by small lightness changes, one violet accent family from the brand, and a separate red that means only "on air".

### Primary

- **Brand Violet** (`brand-violet`): the start of every filled action (Go live, Save, primary buttons), drawn as a gradient into Brand Indigo.
- **Brand Indigo** (`brand-indigo`): the end of the action gradient; keeps white label text at 4.5:1 or better across the whole button.
- **Stage Violet** (`accent`): the interactive accent on dark — focus borders, verse numbers, selection tints (`accent-soft`, `accent-softer`).
- **Brand Cyan** (`brand-cyan`): only the far end of the full brand gradient (avatar, empty-state mark, progress) and the update banner's icon. Never behind text.

### Secondary

- **On-Air Red** (`live` for marks and text, `live-solid` behind white text): the LIVE pill, the ring around the slide on screen (in the live column, the Show grid and the current background tile), the playlist entry on screen, an active Blackout or Hide text. It means "the congregation sees this now" and nothing else.

### Neutral

- **Booth Black** (`bg`): the window, the top bar, the detail area and the Show stage.
- **Console** (`canvas`): list columns, the Show sources, the live column, cards on the sign-in screens.
- **Panel** (`surface`) and **Raised Panel** (`surface-raised`): form sections, playlist entries, default buttons; `surface-hover` for hover.
- **Well** (`field`): the inside of every input — darker than its surroundings, so fields read as recessed.
- **Hairline** (`border`) and **Edge** (`border-strong`): 1px dividers and control outlines; Edge on hover.
- **Paper White** (`text`), **Hymnal Grey** (`text-muted`), **Faint** (`text-faint`, placeholders and slide numbers only).

### Status

- **success** / **warning** / **danger**, each with a `-soft` tint for its background. Warning marks a playlist entry that is not on this laptop; danger marks errors and destructive actions.

### Sections

- **Section colours** (`section-verse`, `section-chorus`, `section-bridge`, `section-intro` for intros and endings, `section-other` for anything else and for Bible passages): the band under each slide card in the Show grid, carrying the slide's number and section name in white. They are categorical, not brand: never red (on air) or violet (the selection), and nowhere but that band.

**The Stage Light Rule.** Brand colour lands on at most three things per screen: the current selection, the primary action, and (when live) the on-air state. Everything else stays in the neutrals.

**The One Red Rule.** Red is reserved for "on air". Errors and destructive actions use `danger` (a pinker red, always as text or a soft tint), never `live-solid`.

## Typography

**Interface Font:** Inter (bundled, 400/500/600/700; `src/renderer/src/ui-fonts.css`)
**Wordmark Font:** Nunito 800 (bundled)

**Character:** One neutral, well-hinted sans for every label, value and heading — the tool disappears into the task. Nunito's rounded heavy cut appears only in the "Pakita" wordmark, echoing the mark.

### Hierarchy

- **Headline** (`headline`): screen titles on the sign-in screens.
- **Title** (`title`): the selected item in a detail area — a song, a passage, a playlist, a style.
- **Subtitle** (`subtitle`): form-section headings (Sections, Arrangements); list-column headings use 1.05rem, the Show sources' strip names 0.7rem, and the Show stage's title 1.15rem.
- **Body** (`body`): everything else. Bible verses read at 1rem with 1.7 line height; prose stays under 65ch.
- **Label** (`label`): field labels in Hymnal Grey above their input.

**The Tabular Rule.** Slide numbers, verse numbers, positions and percentages use tabular numerals.

## Layout

A fixed desktop shell, laid out the way presentation software is: a top bar (3.4rem: brand, the modes, synchronisation, the account) over the current mode, and the live column (21rem) beside both, full height. The live column's head lines up with the top bar. Show has no bottom panel.

**Show** is the default mode and where a service is run: the sources column (the library over the playlist, half each), and the stage, full height (what is in focus: its head, then its slide grid, then a foot with the click hint and the size slider). Every other mode keeps the list column | detail area layout. Every list column, Show's sources included, is `--list-width` (a fifth of the window, from 12.5rem up to the live column's 21rem); the detail area pads 1.6rem top and 2rem sides; list columns are condensed (see Lists). Controls come in three sizes (see Buttons). Groups use 0.5rem gaps; sections separate by 1.25–1.5rem with a hairline under page toolbars.

Below 1180px the live column narrows to 17rem (its transport drops its key caps). The top bar is a container: when it is narrower than 46rem it drops the wordmark and the mode names (they remain as titles and for assistive technology). The window's minimum is 900 × 600 (`src/main/index.ts`).

Slide previews are always 16:9. The Show grid's minimum card width is the operator's slider (8–20rem, 12 by default, kept on the laptop); the live column's slide list scrolls and keeps the current slide in view, as does the grid.

## Elevation & Depth

Depth is tonal first: each layer is a small lightness step up from Booth Black. Shadows are rare and always offset and soft — the sign-in card (`--shadow-lg`), the slide preview (`--shadow`), and a coloured under-glow on filled actions, the current mode and whatever is on screen. No zero-offset halos, no glass.

**The Recessed Field Rule.** Inputs are darker than the surface they sit on; panels are lighter. Never invert this.

## Shapes

Gently rounded and consistent: 6px for small controls and thumbnails, 9px for buttons, inputs, list rows and slide cards, 14px for form sections, 18px for the sign-in card. Slide cards clip their section band to their 9px corners. Pills (999px) only for badges, the LIVE pill and arrangement chips. Borders are 1px; dashed borders mean "add something here".

## Components

### Buttons

- **The One Scale Rule:** buttons, fields and drop-downs come in three sizes, defined once in `style.css`: `md` 2rem at 0.82rem (the default, 9px radius), `sm` 1.75rem at 0.78rem and `xs` 1.45rem at 0.72rem (6px radius). A size is chosen with `.size-md` / `.size-sm` / `.size-xs` on a control or on a whole area (the live column is `sm`, its Previous and Next `md`; list columns are `xs`). Components never set a control's height or font size; `scripts/control-sizes.spec.ts` fails if one does. A text box holding lyrics or verses keeps the body size.
- **Shape:** 500 weight, icon before label with a 0.45rem gap.
- **Default:** Raised Panel with a Hairline border; Edge border and `surface-hover` on hover; 1px press-down.
- **Primary / Go live:** the violet → indigo action gradient, white text, an inner top highlight and a soft violet under-glow; brightens on hover. Go live carries a filled play icon.
- **On air:** `live-solid` with white text — only Blackout while active.
- **Ghost:** transparent, Hymnal Grey, fills on hover — secondary actions and icon-only buttons.
- **Danger:** `danger` text; `danger-soft` fill on hover.
- **Focus:** a 2px `focus` outline offset 2px, everywhere.

### Inputs / Fields

- **Style:** Well background, Hairline border, 9px radius; custom chevron on drop-downs; native date and colour pickers follow the dark scheme.
- **Focus:** Stage Violet border plus a 3px violet ring.
- **Disabled:** 50% opacity.

### Lists

- **Condensed, everywhere:** each list column has a thin header strip (1.6rem, Booth Black: the name in 0.7rem semibold Hymnal Grey, the count in Faint, its actions as icon-only buttons), compact fields (1.45rem), and one line per item (1.35rem, 0.75rem).
- **Rows** are full-width buttons: the title, then anything else about it on the same line in grey (an email, a date, a kind badge), truncated; transparent at rest, Panel on hover, `accent-soft` with a violet hairline when current. Show's library and playlist show titles only. Bible search results are the exception: two lines, because the verse is what the operator chooses by.

### Reordering

- **Drag where the order is the task** — playlist entries and arrangement chips (`src/renderer/src/drag-reorder.ts`). Never on the slide grid: its order comes from the arrangement.
- A `grip` icon in `text-faint` marks what can be dragged (the row's grip; the whole chip). The dragged item dims to 45%; a 2px `accent` line in the gap shows where it will land, and only where the drop would change something.
- **The step buttons stay** (↑ ↓ on rows, ‹ › on chips) for keyboard and for anyone who cannot drag, shown only on the hovered or focused item. Focus follows the item it moved, and every move is announced.

### Unsent changes

- **Saving looks the same online and offline.** What is not uploaded yet carries a small mark at the end of its row: grey while it waits, `warning` when it needs a choice. No banner, and nothing to press: it uploads by itself.
- **The choice is asked in plain words, in a dialog**, a row for each change: what happened, then "Keep mine" and "Use theirs" (or restore it, or let it go). Neither copy is touched until one is pressed.
- **A dialog that loses work names what is lost**, and its safe choice ("Stay signed in") is the primary button.

### Navigation

- **Mode buttons** in the top bar: an icon over a short name, Hymnal Grey at rest; the current mode is a filled violet → indigo pill with white text.
- **The top bar's right end holds two things**, and a third only when a saved change needs the operator ("1 change needs your choice", in `warning`, which opens the dialog that asks). The **sync pill** (999px, Hairline border): a status light and a word or two ("Synced 2:00 PM", "Syncing…", "Offline", "Sync failed", each with "· 2 changes to upload" while some wait), and it is the button — a click syncs now, or, when signed out ("Signed out · Sign in"), opens sign-in; the full message and exact time are in its tooltip. The **account menu** opens from the avatar (the WAI-ARIA menu button pattern: arrows, Home/End, Escape back to the avatar): the name and church, then the rare and lasting actions — Change church, Re-download all, and, after a rule, Sign out. Menu items are `.menu-item` rows in `style.css`.

### Show workspace (signature)

- **Sources:** two condensed list columns (see Lists), titles only, half the height each. The library's strip carries Paste song and New song, over its search; the playlist's strip names the open playlist, over a search box that finds another (an editable combobox), its entries numbered, one not on this laptop marked with a warning icon, the one on screen with a red dot.
- **Slide cards:** the slide's text as the projector fits it, on black, over its section band. **The Click-to-Fire Rule:** while the focused item is what is live, a click puts a slide on screen and the one showing is ringed in On-Air Red; while it is not, a click does nothing and a double-click (or Go live) starts presenting it there. Browsing never puts anything in front of the congregation.
- **Edit** sits in the stage's head for any song shown — from the library, a playlist entry or the live deck — and opens it at the slide on screen; saving comes back to what the grid showed, and a song on screen is corrected there at once, at the same slide.
- **The Follow-Live Rule:** until the operator chooses a song or an entry, the grid shows what is live — its entry of the playlist beside the library, else the live deck itself (a song or a Bible passage started elsewhere). A choice holds the grid until the live entry is chosen again; then it follows entry to entry.
- **Shortcut keys:** while live, each key sits as a key cap at the end of its slide's band — the slide's own key, or 1–0 for each part of a song that has none.

### Live column (signature)

- Not live: "Not presenting", a black monitor reading "Nothing on screen", the projector choice, and one line on how to start.
- Live: a LIVE pill, the title, Edit (a pencil, for a song: opens it in the editor at the slide on screen, from any mode) and Stop; the monitor — the current slide as the projector draws it, with an On-Air Red ring — with the projector note and the projector choice under it; Previous and Next (`md`, Next primary), Blackout (B) and Hide text (T). The live theme choice sits at the very bottom of the column, away from the controls used every slide: a one-off override for when the planned look fails in the room.
- **Its lower part:** in Show, where the grid shows the slides, the saved backgrounds as 16:9 tiles two to a row (Black first; a click sets the live background layer, ringed in red. It stays through Stop until changed or the app closes; while nothing is live the tiles are disabled and the kept one is ringed in Stage Violet, the next Go Live's background). A background is chosen here only, never by a style. In every other mode, and while a song is edited over the grid, every slide of the deck as a list, the current one in a red tint and in view, each section's number key shown; in Bible and beside the song editor, the same backgrounds sit under that list (at most 45% of the column), so the background changes without leaving the reading or the edit.

### Song editor

Laid out as a slide editor's normal view: the song's slides in a column down the side, the open slide large beside it. Each slide stands on its own.

- **Header (pinned):** the song's title and artist, each a field set in its own type (`.editable`: title size for the title, grey for the artist, on the Well with its hairline, so neither reads as plain text), beside the artist its **Style** (the default for songs, named, or any other of the church's; its slides are redrawn as it is chosen), then (for a song just pasted) Review, which goes back to the paste, Edit all lyrics, Versions, Cancel and Save, all on that one row. What stops a save is said under it.
- **The slide list (11rem, scrolled on its own):** numbered thumbnails in the order the song is sung, each its words drawn as the slide's are (font, color and alignment) on black over its part's band (part name, "Own style" when it has one, its shortcut key as a key cap); the open one ringed in Stage Violet. Click one, or ↑ ↓, to open it; drag it, or its step buttons, to move it; the round "+" in the gap below a slide adds one after it; "Add slide" at the end starts a new part.
- **The open slide (always one):** drawn as the projector draws it, with its text box dragged and resized (`TextBoxEditor`, keyboard too). Above, the format bar (`StyleBar`, shared with Styles): Edit text, font, size, color, alignment, place in the box, and Reset to default. What the slide does not set follows the song's style: the font and size pickers start with "Default · …" naming what that is, and an own color has a × to go back to the default. Drawn on black, as every presentation starts. **The On-Slide Rule:** a slide's words are typed where they are drawn, in its own font, color, size and alignment; a blank line starts another slide; ⌘ Enter or Done keeps them, Escape leaves them as they were. Below: its **tag** (Verse, Pre-Chorus, Chorus, Bridge, Tag…, which names it and colors its band) and **name** ("Verse 2"), each this slide's alone, its **shortcut key**, Add slide after, Duplicate and Delete.
- **Repeats are copies:** a slide whose words or look change while other slides have the same words offers "Change them too"; Duplicate copies the look. On save, neighbouring slides of a part are stored together, and a part sung again unchanged is stored once (`song-slides.ts`).
- **Shortcut keys:** any slide can have one (1–9, 0, or a letter but B and T); a key is on one slide, even where another has the same words — given again, it moves, and a note says from which slide. Live, a song with keys of its own answers them; a song without keeps 1–0 for its parts in order.
- **Edit all lyrics:** the open version as one text in place of the slides, as a text editor shows a song: a blank line starts a slide, a line in brackets (`[Chorus]`) starts a part. A song that opens with a plain Verse does not say so. Apply turns it back into slides, each keeping the look and key of the slide at its place in its part; nothing saves until it is applied or cancelled.
- **Versions:** opened from the header; each is its own list of slides, a new one a copy of the version shown.
- **Narrow (editor under 36rem):** the list becomes a strip above the open slide, and the editor scrolls as one.

### Bible

The page opens where it was left, its verses selected, also after a restart. The side column picks the translation, goes to a typed reference, picks a book and chapter, and searches; with no translation on this laptop it is empty and the page says why. The chapter reads as numbered verses, selected as any list is: click one, Shift-click or Shift ↑↓ for a range, ⌘-click (Ctrl-click) to add or leave out one. **Enter or Go live shows the selected verses together on one slide**, numbered inline and captioned with their reference ("John 3:16–18, 20"), their text shrinking to fit the Bible style's box; double-click shows one verse alone. Next and Previous read on through the chapter in steps of as many verses. **Add to playlist** keeps the selection as a reading (without gaps), and a playlist shows a reading the same way: its verses together. While live, every verse on the slide on screen is marked.

### Styles

The church's styles: named looks, any of which a song may choose. One is the default for songs and one, maybe the same, for the Bible; every church starts with **Songs** and **Bible**. The list column names them, a badge on each default, with a search and "+" for a new one; the detail area edits the open one, its name a field in the title's place, as a slide is edited — the same format bar (`StyleBar`, every setting set, so no "Default ·" choices) over a large sample slide on black with its text box dragged and resized. The sample is a song or a Bible slide, as chosen under it. Below the title, what uses the style: what it is the default for (a button makes it one) and how many songs chose it. Duplicate makes a copy that looks as this one does now. A default cannot be deleted until another is chosen; deleting a style songs chose says how many first, and they take the default. Save is enabled only with a change, "Undo changes" puts back the saved style, and "Saved" shows until the next change. A style synchronised from elsewhere never replaces unsaved edits, and opening another style keeps them.

### Tooltips

- Every icon-only control names itself with `v-tooltip` (`src/renderer/src/tooltip.ts`), never `title`: a small raised label (Raised Panel, Edge border, 0.75rem) below the control, or above it at the window's foot, after 400ms on hover and at once on keyboard focus; Escape, a press or leaving hides it. `v-tooltip.truncated` shows a list title or the church's name only when it is cut short.

### Empty states

- A brand-gradient tile holding the area's icon, then one sentence that says what to do.

## Do's and Don'ts

### Do:

- **Do** take every colour, radius and easing from the `:root` tokens in `style.css`.
- **Do** draw icons with `AppIcon` (24-unit grid, 1.75 stroke, round caps).
- **Do** give every icon-only button an accessible name.
- **Do** keep slide previews 16:9 and draw them with `ThemePreview`, which shares the projector's drawing; draw a background swatch with `swatchStyle`, which covers it with the image or still frame.

### Don't:

- **Don't** use Unicode glyphs or emoji as icons.
- **Don't** put white text on the cyan end of the brand gradient.
- **Don't** use red for anything that is not on air.
- **Don't** use gradient text, glass, or coloured left borders on rows or cards.
- **Don't** add a light theme without a design decision: the booth is dark.

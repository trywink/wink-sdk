# Wink: design specifications

The measures, colours and type of the Wink overlay. This file is the reference for iOS and the web. Measures are at 1x
and the same on both, unless a table says otherwise: 1 pt (iOS) = 1 px (web), on a grid of 4. Colours are tokens
(`tokens.css`; light and dark below).

- **Fonts**: Inter (Regular, Medium, SemiBold) and Space Grotesk (Bold), OFL, carried by the overlay and used only by
  it: `ios/Sources/Wink/Fonts/*.ttf` (registered by the iOS SDK) and `web/packages/web/fonts/*.woff2` (loaded by
  the web SDK). Both are subsets (Latin, Latin-1, Latin Extended-A, punctuation, arrows) with `tnum`
  kept for the timer.
- **Voice notes are not transcribed**: «Dictating» shows the waveform and the time in the field's place, with an accent
  border, and no text appears. Stopping it, or reaching its limit, sends nothing: «Writing» comes back with the text,
  the capture and the note attached. «Send» sends them together; «Discard» clears them all.

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#FFFFFF` | `#16161D` | Background of panels and of the capsule |
| `surface` | `#F4F1EC` | `#23232B` | Fields, button groups, cards, tab track |
| `surface2` | `#E6E0D7` | `#3A3A45` | Thumbnails, progress tracks, disabled button |
| `border` | `#E4DFD7` | `#34343F` | Border of panels (light only) and fields |
| `text` | `#16161D` | `#FFF6EF` | Main text and icons |
| `text2` | `#5C5A57` | `#A7A3AE` | Secondary text, labels, sections |
| `iconMuted` | `#77736E` | `#8F8B99` | Disabled icons |
| `accent` | `#FF3D8B` | `#FF3D8B` | Main button, record, counters, the mark's dot |
| `onAccent` | `#16161D` | `#16161D` | Text and icons on accent |
| `accentText` | `#C81E63` | `#FF8FB8` | Links and pink text |
| `accentSoft` | `#FFE0EC` | `#3A1A28` | Background of notices and errors |
| `onAccentSoft` | `#8A1046` | `#FF8FB8` | Text and icons on accentSoft |
| `success` | `#16A34A` | `#4ADE80` | Green light: online (an agent is attending) |
| `warning` | `#D97706` | `#FBBF24` | Not checked yet · little left, of the text's room or of the week · small text in light, `#A25C0C` |
| `danger` | `#DC2626` | `#F87171` | Red light: no connection |
| `linkError` | `#992C46` | `#DB7890` | What does not answer, on the way to the agent |
| `selectedBg` | `#16161D` | `#FFF6EF` | Selected button or tab |
| `selectedFg` | `#FFF6EF` | `#16161D` | Content of what is selected |
| `tooltipBg` | `#16161D` | `#FFF6EF` | Tooltip background |
| `tooltipFg` | `#FFF6EF` | `#16161D` | Tooltip text |
| `markBody` | `#16161D` | `#FFF6EF` | The mark's body in the compact button |
| `markGlyph` | `#FFF6EF` | `#16161D` | The mark's W in the compact button |
| `skeleton` | `#D9D3CA` | `#5A5766` | The lines that stand for a text in a thumbnail |

### Type

| Token | Font | Size / line height | Spacing | Use |
|---|---|---|---|---|
| `title` | Space Grotesk Bold | 20 / 26 | 0 | Panel title |
| `voiceTime` | Space Grotesk Bold | 28 / 34 · iOS 32 / 40 | 0 | Time of a voice note · 24 / 30 in a conversation |
| `body` | Inter Regular | 16 / 24 | 0 | Field text |
| `itemTitle` | Inter Medium | 15 / 20 | 0 | Card title |
| `button` | Inter SemiBold | 15 / 20 | 0 | Buttons of 44 |
| `buttonSm` | Inter SemiBold | 14 / 20 | 0 | Buttons of 36, links |
| `tab` | Inter SemiBold | 14 / 20 | 0 | Active tab |
| `tabOff` | Inter Medium | 14 / 20 | 0 | Inactive tab |
| `caption` | Inter Regular | 13 / 18 | 0 | Labels, metadata, status |
| `message` | Inter Regular | 14 / 20 | 0 | What is said in a conversation |
| `tooltip` | Inter Medium | 13 / 18 | 0 | Tooltips |
| `overline` | Inter SemiBold | 12 / 16 | 0.96 (8 %) | Section titles (capitals) |
| `step` | Inter Regular | 12 / 16 | 0 | What the agent is doing, in a conversation: 2 less at least than what it says |
| `badge` | Inter SemiBold | 11 / 14 | 0 | Counters |

### Measures, icons and elevation

| Element | Value |
|---|---|
| Grid | 4 · spaces 4, 8, 12, 16, 20, 24 |
| Radii | 2 progress · 8 tooltip and field · 10 thumbnail · 14 card and voice note · 18 tab · 22 panel · 28 group · 36 capsule · 50 % round buttons |
| Buttons | 48 bar · 44 microphone and stop · 36 Send, Discard, small and close · minimum touch area 44: it widens the touch area of those of 36 without changing how they are drawn |
| Icons | grid 24 · stroke 2 · round caps and joins · sizes 24 / 20 / 18 (at 18, stroke 2.2–2.5) |
| Mark | 64 compact button · 56 close · stroke of the W 11/100 (15/100 below 32) |
| Elevation, light | panels and capsule: shadow 0 12 32 · 16 % ink + border 1 `border` |
| Elevation, dark | panels and capsule: shadow 0 16 40 · 40 % black, no border |
| Compact button | shadow 0 8 16 · 30 % ink in both schemes |

### Compact button

| Element | Measures | Colour (token) |
|---|---|---|
| Mark | 64 × 64 · speech-bubble pointer, top left corner pointed | body `markBody` · W `markGlyph` · dot `accent` |
| Stroke of the W | 11/100 of the size (15/100 below 32) | `markGlyph` |
| Counter | Ø 20 · ring 2 · centred 6 from the top and outer edges · Inter SemiBold 11/14 · «?» when the agent asks something | `accent` · text `onAccent` · ring `bg` |
| Not paired | the counter, with «!» | `#DC2626` · text white · ring `bg` |
| Shadow | 0 8 16 · 30 % | `ink` |
| Position | 16 from the safe area · draggable, anchors to the nearest side | — |

### Open bar

| Element | Measures | Colour (token) |
|---|---|---|
| Capsule | 72 × 420 · radius 36 · padding 8 | `bg` · border 1 `border` in light only |
| Group (Capture + Record, Draw + Erase) | 56 × 108 · radius 28 · padding 4 · gap 4 | `surface` |
| Button | 48 × 48 · icon 24 · stroke 2 · round caps | icon `text` · disabled `iconMuted` |
| Record (at rest) | circle r 8 stroke 2 + dot r 4 | `text` + dot `accent` |
| Space between blocks | 8 · before Close 12 | — |
| Inbox counter | Ø 18 · ring 2 · centre 11 from the button's top and outer edges | `accent` · text `onAccent` · ring `bg` |
| Close | mark 56 · ✕ stroke 8/100 from 38 to 64 | body `accent` · ✕ `onAccent` |
| Tooltip | height 30 · radius 8 · padding 0 10 · distance 12 · Inter Medium 13/18 | `tooltipBg` · text `tooltipFg` |

### Active bar: recording and drawing

| Element | Measures | Colour (token) |
|---|---|---|
| Recording | filled button Ø 48 · stop icon 10 × 10 radius 2 | `accent` · icon `onAccent` |
| Recording tooltip | «● m:ss», always visible while recording | `accent` · text `onAccent` |
| Drawing | filled button Ø 48 | `selectedBg` · icon `selectedFg` |
| Erase strokes | enabled when there is at least one stroke | `text` (enabled) · `iconMuted` (no strokes) |
| Stroke on the screen | 3 · round caps | `accent` |

### Writing

| Element | Measures | Colour (token) |
|---|---|---|
| Panel | width 440, or 16 from each side on a phone · radius 22 · padding 20 · gap 16 | `bg` · border 1 `border` in light only |
| Header | height 36 · icon 24 · gap 8 · title Space Grotesk Bold 20/26 | icon `accent` · title `text` |
| Attached | 36 × 36 · radius 10 · border 1 · before Close | `surface2` · border `border` |
| Close | Ø 36 · icon 20 | `surface` · icon `text` |
| Label | Inter 13/18 · 8 to the field | `text2` |
| Field | 5 lines · radius 8 · border 1 · padding 8, and 50 on the right for the counter · Inter 16/20 | `surface` · border `border` · focus `accent` |
| Room left | Ø 22 · Ø 28 with its number for the last 20 characters · Ø 34 with none left · ring 2 | `accent` · `warning` · `danger` |
| Microphone | Ø 44 · icon 20 | `surface` · icon `text` |
| Discard | height 36 · padding 0 14 · Inter SemiBold 14/20 · 12 to Send | outline 1 `border` (light) / `surface2` (dark) · text `text` |
| Send | height 36 · padding 10 / 14 · icon 18 stroke 2.2 · gap 6 · Inter SemiBold 14/20 | `accent` · text `onAccent` |
| Send (disabled) | the same, with no interaction | `surface2` · text `text2` |

### Dictating

| Element | Measures | Colour (token) |
|---|---|---|
| Panel | in the field's place · height 104 · radius 14 · border 1 | `surface` · border `accent` |
| Waveform | bars 4 wide · 4 apart · height 8–56 · radius 2 · the newest on the right | heard `accent` · pending `surface2` |
| Time | Space Grotesk Bold 28/34, 32/40 on iOS · tabular figures | `accentText` |
| Limit | «Maximum m:ss» · Inter 13/18 · 2 under the time | `text2` |
| Stop | Ø 44 · a square in a ring | `text` |
| Send | as in Writing: it stops the note and sends it | `accent` · text `onAccent` |
| In a conversation | height 76 · time Space Grotesk Bold 24/30 | — |

### Inbox

| Element | Measures | Colour (token) |
|---|---|---|
| Panel and header | as in Writing | as in Writing |
| Way to the agent | in the header: device, Wink Cloud, computer and agent · 20 each · 4 apart | answers `success` · does not `linkError`, its arrow `danger` · not known yet `text2` |
| Notice | under the header: what keeps tasks from going · Inter 13/18 | `text2` |
| Tabs | track 44 · radius 22 · padding 4 · gap 4 · tab 36 radius 18 | track `surface` · active `selectedBg` / `selectedFg` · inactive `text2` |
| Tab text | active Inter SemiBold 14/20 · inactive Inter Medium 14/20 | — |
| Section | Inter SemiBold 12/16 · spacing 0.96 · capitals · 8 to the card · 16 between sections | `text2` |
| Card | radius 14 · padding 12 · gap 12 · 8 between cards · height by content | `surface` |
| Thumbnail | 56 × 56 · radius 10 | `surface2` |
| Title and metadata | Inter Medium 15/20 (2 lines at most) · 4 · Inter 13/18 | `text` · `text2` |
| Small button | height 36 · padding 0 14 · Inter SemiBold 14/20 | Send `accent`/`onAccent` · Retry outline 1 `border` (light) / `surface2` (dark) |
| Progress | bar 4 · radius 2 · 10 under the row · indicator Ø 18 stroke 2.5 | track `surface2` · fill `accent` |
| Waiting for an agent | a dot of 10 in place of the indicator · no progress bar | yellow · orange with the computer offline · `danger` with no connection |
| Status | circle 32 · icon 18 stroke 2.5 · on a thumbnail, 16 at its corner | done `selectedBg`/`selectedFg` · failed `accentSoft`/`onAccentSoft` · corner `success` or `accent` |
| Question | circle 32 · «?» Space Grotesk Bold 18 | `accent` · text `onAccent` |
| Follow-up | ring 32 · stroke 2 · a tap ticks it | `iconMuted` |
| View link | Inter SemiBold 14/20 | `accentText` |

### What the agent says

Its Markdown, in a conversation. Each line goes by its own letters, from the right in Arabic. A row of the Inbox has the words
without their marks.

| Part | Size | Colour |
|---|---|---|
| Text | `message` · bold in SemiBold · 8 over what follows a blank line | `text` |
| Title, of any level | `button` · 8 over it | `text` |
| Item | its words 14 in from its marker · 14 more for each level, 3 at most | `text` |
| Quote | 12 in · line of 2 at its start | `text2` · line `border` |
| Code | monospaced 13 · in a block, padding 8 10 · radius 8 · 4 over and under | `text` on `surface2` |
| Table | a line for each row, its cells apart by « · » · its first one in SemiBold | `text` |
| Rule | 1 · 8 over and under | `border` |
| Link | underlined | `accentText` |

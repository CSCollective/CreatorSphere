# Workbench design kit (read this before designing)

Make ONE self-contained HTML file in `design/`. Link the kit: `<link rel="stylesheet" href="_kit/wireframe.css">`. Inline any extra CSS/JS; no other files, no build step, no external scripts.

Style: calm, warm, readable. Off-white page, white cards, hairline borders, rounded corners, one terracotta accent used sparingly, serif headings, sans body. Plain words, real-looking copy (never "Lorem ipsum").

## Modes
- **Wireframe** (default): structure and flow, not polish. Use only kit classes. Image areas are `.wf-img` with a short label ("Hero photo"). Use `.wf-line` bars for text you don't need to write out. Add `.wf-pin` + `.wf-note` annotations for anything non-obvious. No colours beyond the kit's.
- **Mock-up**: same structure but real copy, real icons (emoji or inline SVG), the accent used for the main action, and any brand colours you were given (override the CSS variables in `:root`).

## Screens
Wrap each screen in a frame inside `<div class="wf-stage">`: `.wf-phone` (375px), `.wf-tablet` (768px) or `.wf-desktop` (1100px). Put `<p class="wf-label">Home</p>` above each frame. Show 2-4 screens side by side for a flow. Inside a frame use `.wf-screen` for padded content.

## Parts
Layout `.wf-row .wf-col .wf-grid .wf-grow .wf-center .wf-gap-s .wf-gap-l`; bars `.wf-nav` (top) and `.wf-tabbar` (phone bottom, spans with `.on`); content `.wf-card .wf-hero .wf-list .wf-img .wf-avatar .wf-line(.s/.m) .wf-tag(.ok/.warn/.bad)`; controls `.wf-btn(.primary/.ghost/.block) .wf-input .wf-select .wf-textarea .wf-field(label+input) .wf-toggle(.on)`; text `.muted .small`, headings h1-h3.

## Rules
- Mobile first: the phone frame must work at 375px. Tap targets 44px high.
- Accessible: real `<button>`, `<label>`, headings in order, contrast kept.
- Match the app: if the project has an existing look (colours, fonts, components), follow it and say so in one line at the end.
- Reuse what exists: other parts' pages in this project are listed in the Design tab; open them with Read before designing something that must match.
- Never publish anywhere. Write the file and stop. Reply with one line saying what you made.

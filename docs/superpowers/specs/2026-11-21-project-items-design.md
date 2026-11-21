# Workbench project items: design (steps a and b)

Agreed with the owner 2026-11-21. Later steps (c portfolio, d demo + design, e master chat) get their own plans.

## Problem
Workbench projects (MobileMusicApp) and CreatorSphere content (the Choon Deck listing) are not connected. Products and Demos are global screens in the left rail, built on the basic CreatorSphere forms. The Choon Deck listing was made with the basic form, so it has no custom page.

## Decisions
- Left rail: only All projects, New / open folder, the project list, Settings. Remove the Products and Demos entries and screens.
- The second column (now "Apps") is renamed **Parts**. It lists a project's parts: the existing app folders plus **items**. A "+" button adds an item.
- Item types: Product Listing, Portfolio Entry, Demo, Design/Theming, App, Website. App and Website are folders only; nothing is published.
- A Product Listing is a fully custom page that replaces the whole product view on CreatorSphere (`custom_html`). Basic text/image listings stay a CreatorSphere-only feature.
- An item may link to one CreatorSphere row (listing -> product, portfolio -> project, demo -> demo). An existing row can be linked, which is how Choon Deck gets its custom page.
- Items are stored in `~/ClaudeWorkbench/items.json`, never in the project repo.
- Each item with a folder is also a chat/preview scope, like an app today (existing confinement rules).
- Token rule: Claude is never started by the UI on its own. A button only fills the chat draft with a short prompt that points at `CONTRACT.md`; the owner sends it.

## Out of scope here
Portfolio, demo and design flows beyond creating/linking the item; master chat; deleting CreatorSphere rows from the Parts column.

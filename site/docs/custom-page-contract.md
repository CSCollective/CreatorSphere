# CreatorSphere custom page contract

You are writing a single HTML file that becomes the custom page for one CreatorSphere listing (a product in the store) or one project (a piece of previous work). Follow every rule below. The site rejects or breaks pages that don't.

## 1. What you're making

- One self-contained HTML file: inline `<style>` and `<script>`, no other local files.
- 200 KB max (204800 bytes, UTF-8).
- It renders inside a sandboxed iframe on the CreatorSphere site, under the site's own header and breadcrumb. It runs in an opaque origin, with no access to the site, its cookies or its storage.

## 2. Required markers (listings)

A listing page must contain both of these, or the server refuses to save it:

- An element with `data-cs="add-to-cart"`, usually a `<button>`. Clicking it adds the product to the cart. Add `data-qty="2"` (1 to 9) to add more than one.
- An element with `data-cs="price"`. Leave it empty or put a placeholder in it. The site fills in the real price.

Write each marker exactly like that: lowercase, with the value in double or single quotes, in the page's HTML. Markers inside HTML comments don't count.

Never hard-code a price anywhere on the page. The price always comes from the site's database, and checkout uses that price whatever the page shows.

Project pages need no markers.

## 3. `window.CreatorSphere`

The site injects `window.CreatorSphere` before any of your code runs. It is frozen; treat it as read-only.

- `CreatorSphere.product` (listing pages): `id, name, cat, catLabel, price, amount, from, digital, blurb, description, specs[{k,v}], images[], makers[]`.
  - `price` is display text such as `"£24"` or `"From £120"`. `amount` is the number. `from` is true for a starting price.
  - `images` are image or video URLs. `makers` are crew names.
- `CreatorSphere.project` (project pages): `id, title, client, year, blurb, image, tags[], crew[]`.
  - `image` is a URL or empty. `tags` are service ids. `crew` are crew names.
- `CreatorSphere.addToCart(qty)`: adds `qty` (1 to 9) of this listing to the cart and opens it.
- `CreatorSphere.openCart()`: opens the cart.
- `addToCart` and `openCart` only work straight after the visitor clicks or presses a key on your page, and the site takes at most one add per second. Call them from a click handler, never on load or on a timer. If the visitor clicked elsewhere on the site in the last 5 seconds, the add is ignored and the site briefly highlights its own Add button instead. Visitors who reach your page with the Tab key also buy through the site's own bar.
- `CreatorSphere.onCartChange(fn)`: `fn` is called with `{ count, qty, inCart }` once the page has loaded and again on every cart change. `count` is the number of items in the whole cart, `qty` is this listing's quantity and `inCart` is true when it is in the cart.

On project pages `addToCart`, `openCart` and `onCartChange` exist but do nothing.

## 4. What's blocked

- No network. The page's Content Security Policy has `connect-src 'none'` and `form-action 'none'`, so `fetch`, XHR and WebSockets fail, and forms can't be submitted anywhere.
- The frame is sandboxed with scripts only: no form submission, no popups or new windows (`target="_blank"` links and `window.open` do nothing), and no `alert`, `confirm` or `prompt`.
- No navigation. Don't link or redirect anywhere, including meta refresh. If the page navigates itself, the site removes it and shows "This page tried to leave the shop." instead.
- No cookies, and no storage that persists. `localStorage` and `sessionStorage` are in-memory only and are lost on reload.
- No `window.claude.*` or other artifact features.
- Scripts load only from `https://cdnjs.cloudflare.com`, `https://cdn.jsdelivr.net`, `https://unpkg.com`, `https://cdn.tailwindcss.com` and `https://code.jquery.com`. Stylesheets load only from those script CDNs (except Tailwind and jQuery) plus `https://fonts.googleapis.com`. Fonts load only from `https://fonts.gstatic.com`, `https://cdnjs.cloudflare.com` and `https://cdn.jsdelivr.net`. Inline scripts and styles are fine.
- Images and video must be uploaded to the listing (they live on `https://emhtpgfgmtbmscwvpzqq.supabase.co`; use the URLs in `CreatorSphere.product.images`) or be `data:` / `blob:` URIs. Images from any other host are blocked.
- No nested iframes.

## 5. Layout

- The iframe's height follows your content, up to 6000 px. Don't size anything to `100vh` or `height: 100%` of the window, because the frame grows to fit it.
- The site always shows its own price and buy bar under a listing page, so a broken page can still be bought from. The site header, breadcrumb, "Made by" makers and "More from the makers" also stay, on listing and project pages alike, below your page. Don't repeat them.
- Design for widths from 320 px up.

## 6. Minimal example

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  body { margin: 0; padding: 32px; font: 16px/1.5 system-ui, sans-serif; background: #111; color: #eee; }
  button { padding: 14px 22px; font: 700 15px system-ui; cursor: pointer; }
</style>
</head>
<body>
  <h1 id="name"></h1>
  <p>Price: <span data-cs="price"></span></p>
  <button data-cs="add-to-cart" data-qty="1">Add to cart</button>
  <p id="cart"></p>
  <script>
    document.getElementById('name').textContent = CreatorSphere.product.name;
    CreatorSphere.onCartChange(c => { document.getElementById('cart').textContent = c.inCart ? c.qty + ' in your cart' : ''; });
  </script>
</body>
</html>
```

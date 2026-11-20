// Shop-frame preview: runs a project's index.html in the shop's real custom-page frame (site/demo-frame.js)
// and shows the contract check live. Query: p=<project> f=<file> kind=<product|project> id=<item id>.
(async function () {
  const q = new URLSearchParams(location.search);
  const kind = q.get("kind") === "project" ? "project" : "product", id = q.get("id") || "";
  const st = document.getElementById("st"), host = document.getElementById("host"), bar = document.getElementById("bar");
  const say = (t, bad) => { st.textContent = t; st.className = bad ? "err" : ""; };
  if (!window.CSDemo) return say("Contract: can't load demo-frame.js. Set the CreatorSphere site folder in Settings.", true);

  const html = await fetch("/s/" + encodeURIComponent(q.get("p")) + "/" + q.get("f").split("/").map(encodeURIComponent).join("/")).then((r) => r.ok ? r.text() : Promise.reject(new Error("can't read " + q.get("f"))));
  const gbp = (n) => "£" + (Number.isInteger(n) ? n : n.toFixed(2));
  let data;
  const sample = kind === "product"
    ? { id, name: "Sample listing", cat: "print", catLabel: "Print", price: "£24", amount: 24, from: false, digital: false, blurb: "A sample blurb.", description: "", specs: [], images: [], makers: [] }
    : { id, title: "Sample project", client: "Client", year: "2026", blurb: "A sample blurb.", image: "", tags: [], crew: [] };
  try {
    const cat = await fetch("/api/creatorsphere/catalog").then((r) => r.ok ? r.json() : Promise.reject());
    const crew = new Map((cat.crew || []).map((c) => [c.id, c.name]));
    const row = ((kind === "product" ? cat.products : cat.projects) || []).find((x) => x.id === id);
    if (row && kind === "product") {
      const amount = Number(row.price_amount) || 0;
      data = { id: row.id, name: row.name, cat: row.cat, catLabel: (cat.categories || []).find((c) => c.id === row.cat)?.label || row.cat || "",
        price: (row.price_from ? "From " : "") + gbp(amount), amount, from: !!row.price_from, digital: !!row.digital, blurb: row.blurb || "", description: row.description || "",
        specs: row.specs || [], images: row.images || [], makers: (row.makers || []).map((m) => crew.get(m)).filter(Boolean) };
    } else if (row) {
      data = { id: row.id, title: row.title, client: row.client || "", year: row.year || "", blurb: row.blurb || "", image: row.image || "", tags: row.services || [], crew: (row.crew || []).map((m) => crew.get(m)).filter(Boolean) };
    }
  } catch {}
  data = data || sample;

  const ctx = { kind, data, rev: 1, tok: crypto.randomUUID() };
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", CSDemo.PAGE_SANDBOX);
  f.dataset.csPage = kind + ":" + id;
  f.srcdoc = CSDemo.page(html, ctx);
  host.append(f);
  if (kind === "product") { bar.style.display = "block"; bar.textContent = data.price + " · ADD TO CART"; }

  let ready = false;
  const timer = setTimeout(() => { if (!ready) say("Contract: page didn't load (no ready message)", true); }, 3000);
  addEventListener("message", (e) => {
    if (CSDemo.frameOf(e.source) !== f || !e.data || e.data.cs !== 1 || e.data.tok !== ctx.tok) return;
    if (e.data.type === "height") f.style.height = CSDemo.frameHeight(e.data.h) + "px";
    else if (e.data.type === "ready") {
      ready = true; clearTimeout(timer);
      if (kind === "project") return say("Contract OK");
      const miss = [!e.data.marks?.price && "price", !e.data.marks?.cart && "add-to-cart"].filter(Boolean);
      miss.length ? say("Contract: missing " + miss.join(", "), true) : say("Contract OK: price ✓ add-to-cart ✓");
    }
  });
})().catch((e) => { document.getElementById("st").textContent = "Contract: " + e.message; document.getElementById("st").className = "err"; });

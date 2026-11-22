// Shop preview: the real CreatorSphere shop (header, breadcrumb, makers, buy bar) around the page being designed.
// The shop itself is served by the workbench at /cs/site/preview and shows the project's local file in place of the
// published page. Query: p=<project> f=<file> kind=<product|project> id=<row id>. The contract check is live.
(async function () {
  const q = new URLSearchParams(location.search);
  const kind = q.get("kind") === "project" ? "project" : "product", id = q.get("id") || "";
  const st = document.getElementById("st"), shop = document.getElementById("shop");
  const say = (t, bad) => { st.textContent = t; st.className = bad ? "err" : ""; };

  const html = await fetch("/s/" + encodeURIComponent(q.get("p")) + "/" + q.get("f").split("/").map(encodeURIComponent).join("/")).then((r) => r.ok ? r.text() : Promise.reject(new Error("can't read " + q.get("f"))));
  if (kind === "project") say("Contract OK · shop navigation is off in this preview");
  else {
    const has = (m) => new RegExp("data-cs\\s*=\\s*([\"'])" + m + "\\1").test(html.replace(/<!--[\s\S]*?-->/g, ""));
    const miss = [!has("price") && "price", !has("add-to-cart") && "add-to-cart"].filter(Boolean);
    miss.length ? say("Contract: missing " + miss.join(", "), true) : say("Contract OK: price ✓ add-to-cart ✓ · shop navigation is off in this preview");
  }
  addEventListener("message", (e) => {
    if (e.source !== shop.contentWindow || !e.data) return;
    if (e.data.csPreview === "fail") say("Couldn't open this " + kind + " in the shop. It needs to be published, with internet access. " + st.textContent, true);
  });
  shop.src = "/cs/site/preview?" + new URLSearchParams({ p: q.get("p"), f: q.get("f"), kind, id });
})().catch((e) => { document.getElementById("st").textContent = "Contract: " + e.message; document.getElementById("st").className = "err"; });

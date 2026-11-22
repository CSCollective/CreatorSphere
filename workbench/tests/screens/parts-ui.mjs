// Drives the Parts column in a real browser on a scratch HOME: node tests/screens/parts-ui.mjs [outDir]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { startFake, CREW_ID } from "../fake-supabase.mjs";
const { chromium } = createRequire(new URL("../../../site/tests/package.json", import.meta.url))("playwright");
const WB = fileURLToPath(new URL("../../", import.meta.url));
const out = process.argv[2] || os.tmpdir();
const PORT = 4822, BASE = `http://localhost:${PORT}`;
const fake = await startFake();
const home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-ui-"));
const proj = await fs.mkdtemp(path.join(os.tmpdir(), "wb-uiproj-"));
const site = await fs.mkdtemp(path.join(os.tmpdir(), "wb-uisite-"));
await fs.mkdir(path.join(site, "docs")); await fs.writeFile(path.join(site, "support.js"), ""); await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "c\n");
await fs.writeFile(path.join(proj, "package.json"), "{}");
fake.state.products = [{ id: "p1", name: "Choon Deck", cat: "print", price_amount: 5, published: true, makers: [], custom_html: null }];
const srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, CREATORSPHERE_URL: fake.url, WORKBENCH_SECRETS: "file", CLAUDE_BIN: path.join(WB, "tests/fake-claude.mjs"), FAKE_FIXTURE: os.tmpdir(), FAKE_TASKS: '[{"task":"add a readme"}]' }, stdio: "ignore" });
const api = (p, method = "GET", body) => fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
await api("/creatorsphere", "PUT", { crewId: CREW_ID, pin: "123456", repo: site });
await api("/projects/open", "POST", { path: proj, name: "Music" });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(BASE + "/#/p/Music");
  await page.waitForSelector("#apprail .appchip");
  assert.equal(await page.locator('#sidebar a[href="#/products"]').count(), 0, "Products nav is gone");
  assert.equal(await page.locator('#sidebar a[href="#/demos"]').count(), 0, "Demos nav is gone");
  assert.match(await page.locator("#apprail").innerText(), /Parts/i);
  // the chat bar controls fit on one line at the default width
  const bar = await page.locator(".composer .opts").last().evaluate((e) => ({ h: e.getBoundingClientRect().height, sw: e.scrollWidth, cw: e.clientWidth }));
  assert.ok(bar.h < 40 && bar.sw <= bar.cw + 1, "chat bar fits on one line: " + JSON.stringify(bar));
  assert.match(await page.locator("#apprail .appchip").first().getAttribute("title"), /^Master/, "Master is first in Parts");
  await page.locator("#apprail .appchip").first().click();
  await page.waitForSelector(".wtabs button.tab.on");
  assert.match(await page.locator(".wtabs button.tab.on").innerText(), /master/i, "Master opens its plan and run tab");
  await page.locator("#apprail .appchip").nth(1).click(); // an ordinary part
  await page.waitForFunction(() => !/master/i.test(document.querySelector(".wtabs")?.innerText || "x"));
  assert.equal(await page.locator(".wtabs button.tab", { hasText: /master/i }).count(), 0, "no Master tab on ordinary parts");
  await page.locator("#apprail .appchip").first().click();
  await page.waitForFunction(() => /master/i.test(document.querySelector(".wtabs")?.innerText || ""));
  assert.match(await page.locator(".chatcol .ctitle").innerText(), /Master/, "its chat is the master chat");
  await page.locator('#apprail button[title^="Add a part"]').click();
  const dlg = page.locator("dialog[open]");
  await dlg.locator("select").first().selectOption("listing");
  await page.waitForFunction(() => document.querySelector("dialog[open] select:nth-of-type(1)") && [...document.querySelectorAll("dialog[open] option")].some((o) => o.textContent === "Choon Deck"));
  await dlg.locator("label:has-text('CreatorSphere') select").selectOption({ label: "Choon Deck" });
  await dlg.locator("button.go").click();
  await page.waitForSelector(".itembar");
  assert.match(await page.locator(".itembar").innerText(), /Product Listing.*Choon Deck.*linked/s);
  await page.screenshot({ path: path.join(out, "parts-item.png") });
  // widths: drag the bar between chat and workspace; it sticks after a reload and resets on double-click
  const chatW = async () => Math.round((await page.locator(".chatcol").boundingBox()).width);
  const w0 = await chatW(), gb = await page.locator(".gutter").boundingBox();
  await page.mouse.move(gb.x + 4, gb.y + 200); await page.mouse.down(); await page.mouse.move(gb.x + 164, gb.y + 200, { steps: 5 }); await page.mouse.up();
  const w1 = await chatW(); assert.ok(w1 > w0 + 100, `chat widened ${w0} -> ${w1}`);
  await page.reload(); await page.waitForSelector(".gutter");
  assert.ok(Math.abs((await chatW()) - w1) < 3, "width is remembered");
  await page.locator(".gutter").dblclick(); assert.ok(Math.abs((await chatW()) - w0) < 3, "double-click resets");
  // full screen
  await page.locator(".wbody button.tab", { hasText: "Preview" }).click().catch(() => {});
  assert.match(await page.locator("a", { hasText: "open in tab" }).getAttribute("href"), /\/cs-frame\.html\?p=Music&f=creatorsphere%2F|\/cs-frame\.html\?p=Music&f=creatorsphere\//, "open in tab opens the shop preview");
  await page.locator("button", { hasText: "full screen" }).click();
  await page.waitForFunction(() => document.fullscreenElement && document.fullscreenElement.matches("iframe.frame"));
  await page.evaluate(() => document.exitFullscreen());
  await page.locator(".itembar button.danger").click();
  const rm = page.locator("dialog[open]");
  assert.match(await rm.innerText(), /Deletes the CreatorSphere listing "Choon Deck"/);
  const del = rm.locator("button.danger");
  assert.equal(await del.isDisabled(), true);
  await rm.locator("input").fill("wrong");
  assert.equal(await del.isDisabled(), true);
  await page.screenshot({ path: path.join(out, "parts-remove.png") });
  await rm.locator("input").fill("Choon Deck");
  assert.equal(await del.isDisabled(), false);
  await del.click();
  await page.waitForFunction(() => !document.querySelector(".itembar"));
  assert.equal(fake.state.products.length, 0, "product deleted on CreatorSphere");
  // demo and design parts get their own buttons; custom parts can be named
  await page.locator('#apprail button[title^="Add a part"]').click();
  let d2 = page.locator("dialog[open]");
  await d2.locator("select").first().selectOption("demo");
  await d2.locator("input").first().fill("Wireframe");
  await d2.locator("button.go").click();
  await page.waitForSelector(".itembar");
  assert.match(await page.locator(".itembar").innerText(), /Publish demo/i);
  await page.locator('#apprail button[title^="Add a part"]').click();
  d2 = page.locator("dialog[open]");
  await d2.locator("select").first().selectOption("custom");
  await d2.locator("input").first().fill("Poster");
  await d2.locator("input").nth(1).fill("Print");
  await d2.locator("button.go").click();
  await page.waitForFunction(() => document.querySelector(".itembar")?.innerText.includes("Print"));
  // master chat of this project: plan, then approve and run in Build mode
  assert.equal(await page.locator('#sidebar a[href="#/master"]').count(), 0, "no global master");
  await page.locator("#apprail .appchip").first().click();
  await page.waitForSelector(".wbody textarea");
  await page.locator(".wbody textarea").fill("FAKEPLAN do it");
  await page.locator(".wbody button.go", { hasText: "send" }).click();
  await page.waitForSelector("button.go:has-text('approve & run')");
  assert.equal(await page.locator("button.go:has-text('approve & run')").isDisabled(), true, "plan mode cannot run");
  await page.locator(".wbody button.tab", { hasText: "Build" }).click();
  page.on("dialog", (x) => x.accept());
  await page.screenshot({ path: path.join(out, "master.png") });
  await page.locator("button.go:has-text('approve & run')").click();
  await page.waitForFunction(() => document.body.innerText.includes("Plan · done"), null, { timeout: 15000 });
  // the chat shows that Claude is working while a turn runs, and removes it when stopped
  await page.locator("button.tab", { hasText: "Preview" }).click();
  await page.locator(".composer textarea").fill("HANGME");
  await page.locator(".composer button.go").click();
  await page.waitForSelector(".working");
  assert.match(await page.locator(".working").innerText(), /\d+s/);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".working"), null, { timeout: 8000 });
  // attachments: any type by button, and pasted images; they upload at once and are named in the sent message
  await page.locator(".composer input[type=file]").setInputFiles([
    { name: "brief.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
    { name: "loop.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFF") },
    { name: "data.xyz", mimeType: "", buffer: Buffer.from("anything") }]);
  await page.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" })); document.querySelector(".composer textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
  await page.waitForFunction(() => document.querySelectorAll(".achip").length === 4 && [...document.querySelectorAll(".achip small")].every((x) => !/uploading/.test(x.textContent)));
  assert.match(await page.locator(".attach").innerText(), /brief\.pdf[\s\S]*loop\.wav[\s\S]*data\.xyz[\s\S]*pasted-\d+\.png/);
  await page.locator(".composer textarea").fill("use these");
  await page.locator(".composer button.go").click();
  await page.waitForFunction(() => document.querySelectorAll(".achip").length === 0);
  assert.match(await page.locator(".me").last().innerText(), /use these[\s\S]*📎 brief\.pdf/);
  // design kit: a design that links the kit renders styled inside the sandboxed preview, and the tab lists parts' pages too
  await fs.mkdir(path.join(proj, "design"), { recursive: true });
  await fs.writeFile(path.join(proj, "design/kit.html"), '<!doctype html><link rel="stylesheet" href="_kit/wireframe.css"><div class="wf-stage"><div class="wf-phone"><div class="wf-screen"><h1>Hi</h1><button class="wf-btn primary">Go</button></div></div></div>');
  await page.goto(BASE + "/#/p/Music"); await page.waitForSelector(".wtabs");
  await page.locator(".wtabs button.tab", { hasText: "Design" }).click();
  await page.waitForSelector("iframe[title='Design preview']");
  assert.ok((await page.locator(".wbody button.tab").allInnerTexts()).some((t) => /kit\.html · design/i.test(t)), "design file is listed");
  await page.locator(".wbody button.tab", { hasText: "kit.html" }).click();
  const fr = page.frameLocator("iframe[title='Design preview']");
  await fr.locator("h1").waitFor();
  assert.equal(await fr.locator("body").evaluate((e) => getComputedStyle(e).backgroundColor), "rgb(250, 249, 245)", "the kit stylesheet applied");
  assert.equal(await fr.locator(".wf-btn.primary").evaluate((e) => getComputedStyle(e).backgroundColor), "rgb(201, 100, 66)");
  console.log("parts UI ok");
} finally { await browser.close(); srv.kill(); await fake.close?.(); await fs.rm(home, { recursive: true, force: true }); }

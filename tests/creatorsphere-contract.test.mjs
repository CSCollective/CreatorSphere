// Proof tests (test agent): contract edges the implementer's fake does not model.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startFake } from "./fake-supabase.mjs";

let fake, cs;
before(async () => {
  fake = await startFake();
  process.env.CREATORSPHERE_URL = fake.url;
  cs = await import("../creatorsphere.mjs");
});
after(() => fake.close());
beforeEach(() => {
  fake.calls.length = 0;
  fake.state.forced = {};
  cs.configure(async () => ({ crewId: "c1", pin: "123456" }));
});

const row = { id: "p1", name: "Riser", cat: "print", price_amount: 24, price_from: false, digital: false, blurb: "b", description: "", specs: [], images: [], published: true, makers: ["c1"] };

test("page save against a database without 0008 is not reported as saved", async () => {
  // Live today (0005): crew_save_product ignores custom_html and product_json has no custom_html key.
  fake.state.products = [row];
  fake.state.forced.crew_save_product = { ok: true, product: { ...row } };
  await assert.rejects(cs.publish(Buffer.from('<b data-cs="price"></b><button data-cs="add-to-cart">'), { kind: "product", id: "p1" }));
});

test("new demo with a blank title is refused before the upload", async () => {
  // crew_save_demo refuses an empty title ('Give the demo a title'), so the uploaded file would be orphaned.
  await assert.rejects(cs.publish(Buffer.from("<p>x"), { kind: "demo", id: null, title: "   " }));
  assert.equal(fake.calls.filter((c) => c.path.startsWith("/storage")).length, 0);
});


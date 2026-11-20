import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const doc = readFileSync(new URL('../../docs/custom-page-contract.md', import.meta.url), 'utf8');

test('contract names every API, marker and limit', () => {
  for (const s of ['data-cs="add-to-cart"', 'data-cs="price"', 'addToCart', 'openCart', 'onCartChange',
                   "connect-src 'none'", "form-action 'none'", 'This page tried to leave the shop.', '200 KB', '6000', 'emhtpgfgmtbmscwvpzqq.supabase.co', 'data-qty'])
    assert.ok(doc.includes(s), s);
  assert.doesNotMatch(doc, /claude\.ai/);
});

test('the example passes the SQL marker regex', () => {
  const html = /```html\n([\s\S]*?)```/.exec(doc)[1];
  // JS twins of the 0008 checks (comments stripped, exact lowercase quoted values).
  const bare = html.replace(/<!--[\s\S]*?(-->|$)/g, '');
  assert.match(bare, /(?<![\w-])data-cs\s*=\s*("add-to-cart"|'add-to-cart')(?![\w-])/);
  assert.match(bare, /(?<![\w-])data-cs\s*=\s*("price"|'price')(?![\w-])/);
  assert.ok(html.split('\n').filter(Boolean).length <= 20);
  assert.ok(html.includes('CreatorSphere.product.name') && html.includes('onCartChange'));
});

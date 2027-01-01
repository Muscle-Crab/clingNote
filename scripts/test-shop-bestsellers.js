const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const babel = require('@babel/core');
const { parse, compileTemplate } = require('@vue/compiler-sfc');

const src = path.join(__dirname, '..', 'src');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  if (req.startsWith('@/')) req = path.join(src, req.slice(2));
  return origResolve.call(this, req, ...rest);
};
const toCjs = (code, filename) => babel.transformSync(code, {
  filename, babelrc: false, configFile: false,
  presets: [[require.resolve('@babel/preset-env'), { targets: { node: 'current' }, modules: 'commonjs' }]],
}).code;
require.extensions['.vue'] = (mod, filename) => {
  const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename });
  assert.deepEqual(errors, []);
  const out = compileTemplate({ source: descriptor.template.content, filename, id: 'shop-test' });
  assert.deepEqual(out.errors, []);
  mod._compile(toCjs(descriptor.script.content, filename), filename);
  const tpl = toCjs(out.code, filename);
  const tm = { exports: {} };
  new Function('require', 'module', 'exports', tpl)(require, tm, tm.exports);
  mod.exports.default.render = tm.exports.render;
};
const origJs = require.extensions['.js'];
require.extensions['.js'] = (mod, filename) => {
  if (filename.startsWith(src)) mod._compile(toCjs(fs.readFileSync(filename, 'utf8'), filename), filename);
  else origJs(mod, filename);
};

const { createSSRApp } = require('vue');
const { renderToString } = require('@vue/server-renderer');
const { SHOP_ITEMS, SHOP_CATEGORIES, shopLink } = require('../src/config/shopItems.js');
const ShopView = require('../src/views/ShopView.vue').default;

(async () => {
  const ids = new Set(SHOP_ITEMS.map((i) => i.id));
  assert.equal(ids.size, SHOP_ITEMS.length);
  for (const id of ['daily-planner','weekly-planner','planner-2027','habit-tracker','notebook','dotted','pens','atomic-habits','deep-work','gtd','eat-frog','essentialism']) {
    assert.ok(ids.has(id), 'Missing existing item: ' + id);
  }
  const html = await renderToString(createSSRApp(ShopView));
  const products = SHOP_ITEMS.filter((i) => i.url.includes('/dp/'));
  assert.ok(products.length >= 15 && products.length <= 30);
  assert.equal(new Set(products.map((i) => i.url)).size, products.length);
  for (const item of SHOP_ITEMS) {
    assert.ok(SHOP_CATEGORIES.includes(item.category), item.id);
    const link = shopLink(item);
    const url = new URL(link);
    assert.equal(url.protocol, 'https:', item.id);
    assert.equal(url.hostname, 'www.amazon.com', item.id);
    assert.deepEqual(url.searchParams.getAll('tag'), ['grobe200a-20'], item.id);
    if (item.url.includes('/dp/')) {
      assert.match(link, /^https:\/\/www\.amazon\.com\/dp\/[A-Z0-9]{10}\?tag=grobe200a-20$/);
    }
    assert.equal(html.split('data-test="shop-item-' + item.id + '"').length - 1, 1, item.id);
    assert.ok(html.includes('href="' + link.replaceAll('&', '&amp;') + '"'), item.id + ' link');
  }
  const disclosure = 'As an Amazon Associate I earn from qualifying purchases.';
  assert.equal(html.split(disclosure).length - 1, 1);
  assert.ok(html.indexOf(disclosure) > html.lastIndexOf('</section>'));
  const vue = fs.readFileSync(path.join(src, 'views/ShopView.vue'), 'utf8');
  const style = vue.match(/\.shop-disclosure\s*\{([^}]*)\}/);
  assert.ok(style);
  assert.match(style[1], /font-size:\s*11px/);
  assert.doesNotMatch(style[1], /display:\s*none|visibility:\s*hidden|opacity:\s*0/);
  const { compileStyle } = require('@vue/compiler-sfc');
  const { descriptor } = parse(vue, { filename: 'ShopView.vue' });
  const compiled = compileStyle({ source: descriptor.styles[0].content, filename: 'ShopView.vue', id: 'data-v-shop', scoped: true });
  assert.deepEqual(compiled.errors, []);
  const luminance = (hex) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const lightColors = new Map();
  for (const [, selectors, body] of compiled.code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const color = body.match(/(?:^|;)\s*color:\s*(#[0-9a-f]{6})/i);
    if (!color) continue;
    for (const selector of selectors.split(',')) {
      const sel = selector.trim();
      if (sel.startsWith('html[data-theme="light"] ')) lightColors.set(sel, color[1]);
    }
  }
  const expected = {
    '.shop-page': '.shop-page[data-v-shop]',
    '.shop-item': '.shop-item[data-v-shop]',
    '.shop-back': '.shop-back[data-v-shop]',
    '.shop-title': '.shop-title[data-v-shop]',
    '.shop-sub': '.shop-sub[data-v-shop]',
    '.shop-cat': '.shop-cat[data-v-shop]',
    '.shop-item i': '.shop-item i[data-v-shop]',
    '.shop-title i': '.shop-title i[data-v-shop]',
    '.shop-disclosure': '.shop-disclosure[data-v-shop]',
  };
  for (const [name, selector] of Object.entries(expected)) {
    const color = lightColors.get('html[data-theme="light"] ' + selector);
    assert.ok(color, 'Missing light-mode color for ' + name);
    for (const bg of ['#F3F5FA', '#FFFFFF']) {
      assert.ok(contrast(color, bg) >= 4.5, name + ' light-mode contrast: ' + contrast(color, bg).toFixed(2));
    }
  }
  console.log('ClingNote shop tests passed: ' + products.length + ' new products, ' + SHOP_ITEMS.length + ' total items.');
})().catch((err) => { console.error(err); process.exit(1); });

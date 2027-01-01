// Watch page: silent 10s incremental refresh, sender-first cards.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
const cf = readFileSync(new URL('../cloudflare/app.js', import.meta.url), 'utf8');
assert.equal(js, cf, 'cloudflare app.js matches public');
assert.ok(js.includes('setInterval(renderWatch, 10000)'), 'refresh every 10s');
assert.ok(!js.includes('setInterval(renderWatch, 5000)'), 'no 5s refresh');
assert.ok(js.includes('كل ١٠ ثوانٍ'), 'label says 10 seconds');
// Incremental: existing nodes kept via signature map, no full rebuild of list
const watch = js.slice(js.indexOf('async function pageWatch'), js.indexOf('function workCard'));
assert.ok(watch.includes('seen.get(String(m.id)) === html'), 'unchanged cards untouched');
assert.ok(!watch.includes('d.messages.map(msgHtml).join'), 'no full-list innerHTML rebuild');
assert.ok(watch.includes('nearBottom') && watch.includes('keepTop'), 'scroll position preserved');
assert.ok(watch.includes('document.hidden'), 'skips refresh while hidden');
// Sender header + full text + optional fold for very long messages
assert.ok(js.includes('class="msg-head"') && js.includes('data-mid='), 'sender header on card');
assert.ok(js.includes('msg-more') && js.includes('عرض المزيد'), 'long message fold button');
assert.ok(css.includes('.watch-chat .msg{animation:none}'), 'no flicker animation on watch');
assert.ok(css.includes('unicode-bidi:plaintext'), 'mixed Arabic/English/code lines safe');
console.log('watch-silent: OK');

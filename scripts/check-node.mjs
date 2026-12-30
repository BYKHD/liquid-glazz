import assert from "node:assert/strict";
import { format } from "node:util";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";

assert.equal(typeof window, "undefined");
assert.equal(typeof document, "undefined");
// React only logs what it finds wrong with a server render, and carries on.
const errors = [];
console.error = (...args) => { errors.push(format(...args)); };
const { GlassBackdrop, GlassGroup, Glass, GlassLoupe } = await import("liquid-glazz");
const render = variant => renderToString(h(GlassBackdrop, null,
  h(GlassGroup, { variant }, h(Glass, { asChild: true }, h("button", null, "Search")))));
assert.match(render("regular"), /data-glass-path="frost"/);
assert.match(render("clear"), /data-glass-path="frost"/);
assert.doesNotMatch(render("identity"), /data-glass-path|data-glass-surface|<filter/);
for (const held of [true, false]) {
  const loupe = renderToString(h(GlassLoupe, { held }, h("button", null, "Knob")));
  assert.match(loupe, /<button[^>]*data-glass-member/);
  if (held) assert.match(loupe, /data-glass-loupe="held"/);
  else {
    assert.match(loupe, /data-glass-loupe-surface="rest"/);
    assert.doesNotMatch(loupe, /data-glass-unmeasured|data-glass-loupe=|<filter/);
  }
}
assert.deepEqual(errors, []);
console.log("Server-rendered regular, clear, identity, and held and resting loupes with no DOM.");

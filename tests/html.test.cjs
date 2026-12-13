const assert = require("node:assert/strict")
const { test } = require("node:test")
const { escapeHtml, fillHtml } = require("../lib/html.ts")

test("values put into HTML are always escaped", () => {
  assert.equal(escapeHtml(`<b>"Tom" & 'Ann'</b>`), "&lt;b&gt;&quot;Tom&quot; &amp; &#39;Ann&#39;&lt;/b&gt;")
  assert.equal(fillHtml("<p>{{name}}</p>", { name: "<script>" }), "<p>&lt;script&gt;</p>")
  assert.equal(fillHtml("<p>{{price}}</p>", { price: "$& $1" }), "<p>$&amp; $1</p>")
})
test("HTML already made goes in as it is; a missing value is an error", () => {
  assert.equal(fillHtml("<ul>{{{rows}}}</ul>", { rows: "<li>1</li>" }), "<ul><li>1</li></ul>")
  assert.equal(fillHtml("<p>{{a}}</p>", { a: "{{b}}" }), "<p>{{b}}</p>")
  assert.throws(() => fillHtml("<p>{{a}}</p>", {}), /No value for a/)
})

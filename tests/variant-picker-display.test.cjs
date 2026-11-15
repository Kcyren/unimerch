const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")

function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const context = { exports: {}, require: (name) => dependencies[name] ?? require(name) }
  vm.runInNewContext(code, context)
  return context.exports
}

const choice = load("lib\\variant-choice.ts")
const photos = load("lib\\variant-photo-selection.ts")
const common = {
  "@/lib/supabase/client": {},
  "@/lib/variants": {},
  "@/lib/variant-choice": choice,
  "@/lib/variant-photo-selection": photos,
  "@/lib/utils": { cn: (...classes) => classes.filter(Boolean).join(" ") },
}
const variants = [
  { id: "red-s", name: "Red S", options: { Design: "Seal", Color: "Red", Size: "S" }, stock: 2, price: 10, imageUrl: "red.png" },
  { id: "red-m", name: "Red M", options: { Design: "Seal", Color: "Red", Size: "M" }, stock: 0, price: 10, imageUrl: "red.png" },
]
const options = { variants, stock: 2, legacySizes: [] }

test("variant buttons show labels without photos and retain stock availability", () => {
  const { VariantPicker } = load("components\\marketplace\\variant-picker.tsx", common)
  const html = renderToStaticMarkup(React.createElement(VariantPicker, {
    options, selection: { variant: variants[0], legacySize: null }, preOrder: false, onSelect() {},
  }))
  assert.doesNotMatch(html, /<img\b/)
  assert.match(html, />Seal<\/button>/)
  assert.match(html, />Red<\/button>/)
  assert.match(html, />S<\/button>/)
  assert.match(html, /disabled=""[^>]*>M<\/button>/)
})

test("selecting a design still previews its matching photo", () => {
  const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
  const { VariantPicker } = load("components\\marketplace\\variant-picker.tsx", {
    ...common,
    react: { useState: (initial) => [initial, () => {}] },
    "react/jsx-runtime": jsx,
  })
  const previews = []
  const tree = VariantPicker({
    options, selection: { variant: null, legacySize: null }, preOrder: false,
    onSelect() {}, onPreview: (url) => previews.push(url),
  })
  function find(node, predicate) {
    if (!node || typeof node !== "object") return null
    if (predicate(node)) return node
    const children = node.props?.children
    for (const child of (Array.isArray(children) ? children.flat(Infinity) : [children])) {
      const match = find(child, predicate)
      if (match) return match
    }
    return null
  }
  const button = find(tree, (node) => node.type === "button" && node.props.children === "Seal")
  assert.ok(button)
  button.props.onClick()
  assert.deepEqual(previews, ["red.png"])
})

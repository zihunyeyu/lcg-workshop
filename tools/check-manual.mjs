import assert from 'node:assert/strict'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const manualRoot = resolve(process.argv[2] ?? fileURLToPath(new URL('../manual', import.meta.url)))
const expected = [
  'api-data.json',
  'cookbook-index.json',
  'index.html',
  'llms.txt',
  'mod-ai-author.md',
  'mod-ai-reviewer.md',
]

const restrictedContent = [
  ['local home or temporary path', /(?:\/(?:home|Users|var\/tmp)\/[^\s"'<>/]+|[A-Z]:\\+Users\\+)/],
  ['private content or test path', /(?:docs\/local\/|tools\/local\/|local\/tests\/|\.local\/share\/)/],
  ['path to an official content implementation', /Mods\/official-content-pack\/[\w./-]+/],
  ['credential-shaped text', /(?:gh[pousr]_[a-z\d]{25,}|github_pat_[a-z\d_]{25,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i],
  ['source map or packaged media', /(?:sourceMappingURL\s*=|data:(?:image|audio|video|font)\/)/i],
]

assert.deepEqual(readdirSync(manualRoot).sort(), expected, 'unexpected or missing public manual files')
const files = new Map(
  expected.map((name) => {
    const path = resolve(manualRoot, name)
    assert.ok(lstatSync(path).isFile(), `${name}: expected a regular file`)
    const data = readFileSync(path, 'utf8')
    assert.ok(data.trim(), `${name}: empty file`)
    for (const [label, pattern] of restrictedContent) {
      assert.ok(!pattern.test(data), `${name}: found ${label}`)
    }
    return [name, data]
  }),
)

const page = files.get('index.html')
const ids = new Set()
const links = []
const markup = page.replace(/<!--[\s\S]*?-->|(<(?:script|style)\b[^>]*>)[\s\S]*?<\/(?:script|style)>/gi, '$1')
for (const tag of markup.matchAll(/<([a-z][\w:-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
  const attributes = new Map()
  for (const attr of tag[2].matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attributes.set(attr[1].toLowerCase(), attr[2] ?? attr[3] ?? attr[4])
  }
  if (attributes.has('id')) {
    const id = attributes.get('id')
    assert.ok(!ids.has(id), `index.html: duplicate ID ${id}`)
    ids.add(id)
  }
  const element = tag[1].toLowerCase()
  assert.ok(!['iframe', 'embed', 'object', 'base'].includes(element), `index.html: disallowed <${element}>`)
  for (const name of ['src', 'srcset', 'poster', 'action']) {
    assert.ok(!attributes.has(name), `index.html: unexpected ${name} on <${element}>`)
  }
  if (attributes.has('href')) {
    assert.equal(element, 'a', `index.html: unexpected href on <${element}>`)
    links.push(attributes.get('href'))
  }
}
assert.ok(ids.size, 'index.html: no IDs')
for (const style of page.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
  assert.ok(!/@import\b|url\s*\(/i.test(style[1]), 'index.html: unexpected CSS resource')
}

function checkLink(link, from) {
  if (link.startsWith('https://')) return
  const [path, fragment] = link.split('#', 2)
  const target = path.replace(/^\.\//, '')
  assert.ok(!target || files.has(target), `${from}: missing local target ${target}`)
  if (fragment && (!target || target === 'index.html')) {
    assert.ok(ids.has(decodeURIComponent(fragment)), `${from}: missing HTML fragment ${fragment}`)
  }
}

for (const link of links) checkLink(link, 'index.html')
for (const name of expected.filter((name) => name !== 'index.html')) {
  assert.ok(links.includes(`./${name}`), `index.html: missing public link to ${name}`)
}
for (const name of ['llms.txt', 'mod-ai-author.md', 'mod-ai-reviewer.md']) {
  for (const link of files.get(name).matchAll(/]\((\.\/[^ )]+|#[^ )]+)\)/g)) {
    checkLink(link[1], name)
  }
}

const api = JSON.parse(files.get('api-data.json'))
const cookbook = JSON.parse(files.get('cookbook-index.json'))
assert.equal(api.version, 1, 'api-data.json: unsupported schema')
assert.equal(cookbook.version, 1, 'cookbook-index.json: unsupported schema')
assert.match(api.revision, /^[\da-f]{12,}$/i, 'api-data.json: invalid SDK revision')
assert.equal(cookbook.revision, api.revision, 'cookbook-index.json: SDK revision mismatch')
assert.ok(page.includes(api.revision), 'index.html: missing SDK revision')
assert.ok(files.get('llms.txt').includes(api.revision), 'llms.txt: missing SDK revision')

const apiIds = new Set()
const apiNames = new Set()
const related = []
for (const group of [api.types, api.relatedTypes, api.factories]) {
  assert.ok(Array.isArray(group) && group.length, 'api-data.json: missing API entries')
  for (const entry of group) {
    checkApiEntry(entry, entry.name)
    for (const member of entry.members ?? []) checkApiEntry(member, `${entry.name}.${member.name}`)
  }
}
for (const id of related.flat()) {
  assert.ok(apiIds.has(id), `api-data.json: unknown related API ID ${id}`)
}
assert.ok(Array.isArray(api.groups) && api.groups.length, 'api-data.json: missing API groups')
for (const group of api.groups) {
  assert.ok(group.title && Array.isArray(group.names), 'api-data.json: invalid API group')
  for (const name of group.names) {
    assert.ok(apiNames.has(name), `api-data.json: unknown API group entry ${name}`)
  }
}

function checkApiEntry(entry, name) {
  assert.ok(name && ids.has(entry.id), `api-data.json: missing HTML ID ${entry.id}`)
  assert.ok(!apiIds.has(entry.id), `api-data.json: duplicate API ID ${entry.id}`)
  assert.match(entry.source.path, /^(?:src|sdk)\/[\w./-]+$/, `api-data.json: invalid source for ${name}`)
  assert.ok(!entry.source.path.split('/').includes('..'), `api-data.json: invalid source for ${name}`)
  assert.ok(Number.isInteger(entry.source.line) && entry.source.line > 0, `api-data.json: invalid line for ${name}`)
  apiIds.add(entry.id)
  apiNames.add(name)
  related.push(entry.related ?? [], ...(entry.overloads ?? []).map((overload) => overload.related))
}

assert.ok(Array.isArray(cookbook.recipes) && cookbook.recipes.length, 'cookbook-index.json: no recipes')
const recipeIds = new Set()
for (const recipe of cookbook.recipes) {
  assert.ok(recipe.id && !recipeIds.has(recipe.id), 'cookbook-index.json: missing or duplicate recipe ID')
  assert.ok(recipe.title && recipe.mechanism && recipe.summary, `cookbook-index.json: incomplete recipe ${recipe.id}`)
  assert.match(recipe.anchor, /^#.+$/, `cookbook-index.json: invalid anchor for ${recipe.id}`)
  checkLink(recipe.anchor, 'cookbook-index.json')
  assert.ok(Array.isArray(recipe.api) && recipe.api.length, `cookbook-index.json: no API for ${recipe.id}`)
  for (const name of recipe.api) {
    assert.ok(apiNames.has(name), `cookbook-index.json: unknown API ${name} in ${recipe.id}`)
  }
  recipeIds.add(recipe.id)
}

console.log(`Checked public manual files (${ids.size} HTML IDs, ${apiIds.size} API IDs, ${recipeIds.size} recipes)`)

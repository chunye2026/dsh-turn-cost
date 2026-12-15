/**
 * Runtime-artifact patch for @deepseek-ai/dsh-client-ui-chat@0.3.0-rc.2.
 *
 * Adds the generic conversation.chat.turnUsage.details list slot to the
 * existing usage dialog, after (not inside) its <dl>, and passes the Turn
 * number + renderSlot into TurnUsagePanel. Idempotent.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const acorn = require('acorn')

function defaultChatDir() {
  if (process.env.DSH_INSTALL_DIR) {
    return path.resolve(path.dirname(process.env.DSH_INSTALL_DIR), 'dsh-client-ui-chat')
  }
  // Test/development fallback for this machine's npm-installed DSH snapshot.
  return 'C:/Users/Chnhuye/AppData/Local/npm-cache/_npx/61dd95c44a211f56/node_modules/@deepseek-ai/dsh-client-ui-chat'
}

const file = path.join(defaultChatDir(), 'lib', 'client.js')
let source = fs.readFileSync(file, 'utf8')
const marker = 'data-turn-usage-details-extra'

if (source.includes(marker)) {
  console.log(`already patched: ${file}`)
  process.exit(0)
}

function replaceExactly(oldText, newText) {
  const count = source.split(oldText).length - 1
  if (count !== 1) throw new Error(`expected exactly one occurrence, found ${count}: ${oldText.slice(0, 120)}`)
  source = source.replace(oldText, newText)
}

replaceExactly(
  'function TurnUsagePanel({usage,t}){',
  'function TurnUsagePanel({usage,t,turn,renderSlot}){'
)

replaceExactly(
  'usageAction:detailed&&data.tokenUsage!==void 0?(0,react_jsx_runtime.jsx)(TurnUsagePanel,{usage:data.tokenUsage,t}):null',
  'usageAction:detailed&&data.tokenUsage!==void 0?(0,react_jsx_runtime.jsx)(TurnUsagePanel,{usage:data.tokenUsage,t,turn:data.turn,renderSlot}):null'
)

const declarationMarker = '"conversation.chat.assistant-actions":{kind:`list`,scope:`session`}}},TurnTailNodeView'
replaceExactly(
  declarationMarker,
  '"conversation.chat.assistant-actions":{kind:`list`,scope:`session`},"conversation.chat.turnUsage.details":{kind:`list`,scope:`session`}}},TurnTailNodeView'
)

// Locate the existing <dl data-turn-usage-details> call with a JS parser and
// insert a sibling block after it, inside the dialog's outer div children.
const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', ranges: true })
function walk(node, parent, visit) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return
  visit(node, parent)
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end' || key === 'range' || key === 'loc' || key === 'parent') continue
    if (Array.isArray(value)) for (const child of value) walk(child, node, visit)
    else if (value && typeof value.type === 'string') walk(value, node, visit)
  }
}

let inserted = false
walk(ast, null, (node, parent) => {
  if (inserted || node.type !== 'CallExpression') return
  const [tag] = node.arguments
  if (!tag || tag.type !== 'TemplateLiteral' || tag.quasis.length !== 1) return
  if (tag.quasis[0].value.cooked !== 'dl') return
  const objectArg = node.arguments[1]
  if (!objectArg || objectArg.type !== 'ObjectExpression') return
  const hasDataAttr = objectArg.properties.some((property) => {
    if (property.type !== 'Property') return false
    const key = property.key
    const keyName = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? key.value : undefined
    return keyName === 'data-turn-usage-details'
  })
  if (!hasDataAttr) return
  if (!parent || parent.type !== 'ArrayExpression') throw new Error('usage <dl> is not an array element')
  const children = parent.elements
  if (children.at(-1) !== node) throw new Error('usage <dl> is not the final built-in detail row')
  const closeBracket = parent.end - 1
  if (source[closeBracket] !== ']') throw new Error('could not locate the children array closing bracket')
  const extra = ', (0,react_jsx_runtime.jsx)(`div`,{"data-turn-usage-details-extra":true,children:renderSlot(`conversation.chat.turnUsage.details`,{turn,usage})})'
  source = source.slice(0, closeBracket) + extra + source.slice(closeBracket)
  inserted = true
})

if (!inserted) throw new Error('could not locate the turn usage dialog insertion point')

// Parse the complete result before writing anything; a syntax error should never be persisted.
acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script' })
fs.writeFileSync(file, source, 'utf8')
console.log(`patched: ${file}`)

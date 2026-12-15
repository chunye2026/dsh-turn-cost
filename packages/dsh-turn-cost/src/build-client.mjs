/** Build the plain-JS ModuleLoader artifact from the template and cost core. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const template = fs.readFileSync(path.join(here, 'client.template.js'), 'utf8')
let core = fs.readFileSync(path.join(here, 'cost-core.mjs'), 'utf8')
const marker = '/*__COST_CORE__*/'
if (!template.includes(marker)) throw new Error('cost-core marker missing')

// The core is dependency-free. Strip ESM's export keyword when embedding it
// inside the factory closure; its top-level declarations become closure locals.
core = core.replace(/^export /gm, '')
const output = template.replace(marker, core.trimEnd())
fs.writeFileSync(path.join(root, 'client.js'), output, 'utf8')
console.log(`built ${path.join(root, 'client.js')} (${Buffer.byteLength(output)} bytes)`)

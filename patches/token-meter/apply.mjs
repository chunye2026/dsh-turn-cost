/**
 * Runtime-artifact patch for @deepseek-ai/dsh-token-meter@0.3.0-rc.2.
 *
 * 1. copies the new pure projection module into the package lib/ and src/;
 * 2. imports it in lib/index.js and registers it in the Service.init sequence.
 * Idempotent. Works only on the pinned npm-installed DSH snapshot.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
function defaultTokenMeterDir() {
  if (process.env.DSH_INSTALL_DIR) {
    return path.resolve(path.dirname(process.env.DSH_INSTALL_DIR), 'dsh-token-meter')
  }
  return 'C:/Users/Chnhuye/AppData/Local/npm-cache/_npx/61dd95c44a211f56/node_modules/@deepseek-ai/dsh-token-meter'
}
const pkg = defaultTokenMeterDir()
const moduleSource = path.join(here, 'turn-attempts-projection.js')
const indexPath = path.join(pkg, 'lib', 'index.js')
let source = fs.readFileSync(indexPath, 'utf8')

for (const target of [
  path.join(pkg, 'lib', 'turn-attempts-projection.js'),
  path.join(pkg, 'src', 'turn-attempts-projection.js'),
]) {
  fs.copyFileSync(moduleSource, target)
}

const importLine = 'import { turnTokenAttemptsProjectionDefinition } from "./turn-attempts-projection.js";'
if (!source.includes(importLine)) {
  const after = 'import { assembleAssistantStream, lastAssistantStreamChunk } from "@deepseek-ai/dsh-llm";'
  if (source.split(after).length - 1 !== 1) throw new Error('token-meter import anchor changed')
  source = source.replace(after, `${after}\n${importLine}`)
}

const registerLine = '\t\tawait ctx.sessionProjections.register(turnTokenAttemptsProjectionDefinition);'
if (!source.includes(registerLine)) {
  const after = '\t\tawait ctx.sessionProjections.register(contextBreakdownProjectionDefinition);'
  if (source.split(after).length - 1 !== 1) throw new Error('token-meter registration anchor changed')
  source = source.replace(after, `${after}\n${registerLine}`)
}

fs.writeFileSync(indexPath, source, 'utf8')
console.log(`patched: ${indexPath}`)

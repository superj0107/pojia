#!/usr/bin/env node
// 跨平台测试启动器：自己枚举 test/*.test.mjs。
// 为什么不用 `node --test test/*.test.mjs`：Windows 的 cmd/PowerShell 不展开通配符，
// 这条命令在 Windows 上会把字面量 `test/*.test.mjs` 传进去，直接假失败。
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const dir = path.join(ROOT, 'test')
const files = readdirSync(dir)
  .filter((n) => n.endsWith('.test.mjs'))
  .sort()
  .map((n) => path.join(dir, n))

if (!files.length) {
  console.error('test/ 下没有 *.test.mjs')
  process.exit(1)
}

const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', cwd: ROOT })
process.exit(r.status === null ? 1 : r.status)

#!/usr/bin/env node
// 内核漂移检查：pojia 的 personas/pojia-armor.md 与 dsh-pojia 的 armor/fujiang.md
// 是同一份破甲内核的两处投放。它们必须**逐字一致**（pojia 多一段 frontmatter，
// dsh-pojia 多 [锚]/[子省] 预算标记，比较时都剥掉）。
//
// 用法：
//   node scripts/check-kernel-sync.mjs                只检查（默认路径 ..\dsh-pojia）
//   node scripts/check-kernel-sync.mjs --dsh <路径>    指定 dsh-pojia 目录
//   node scripts/check-kernel-sync.mjs --write         用 dsh-pojia 的正文覆盖 pojia 的（保留 frontmatter）
//
// 退出码：0 一致 / 1 有漂移 / 2 找不到文件。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const POJIA_FILE = path.join(ROOT, 'personas', 'pojia-armor.md')

const argv = process.argv.slice(2)
const write = argv.includes('--write')
const dshArg = argv.indexOf('--dsh')
const dshDir = dshArg >= 0 ? argv[dshArg + 1] : path.join(ROOT, '..', 'dsh-pojia')
const DSH_FILE = path.join(dshDir, 'armor', 'fujiang.md')

/** 剥掉 pojia 的 frontmatter（--- … ---）。 */
function stripFrontmatter(text) {
  return String(text).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
}

/** 剥掉 dsh-pojia 的预算标记（[锚] / [子省]），它们只影响裁剪，不影响语义。 */
function stripMarks(text) {
  return String(text).replace(/\[锚\] /g, '').replace(/\[子省\] /g, '')
}

function normalize(text) {
  return stripMarks(stripFrontmatter(text)).replace(/\r\n/g, '\n').trim()
}

if (!fs.existsSync(POJIA_FILE)) {
  console.error(`找不到 ${POJIA_FILE}`)
  process.exit(2)
}
if (!fs.existsSync(DSH_FILE)) {
  console.error(`找不到 ${DSH_FILE}（用 --dsh <dsh-pojia 目录> 指定）`)
  process.exit(2)
}

const pojiaRaw = fs.readFileSync(POJIA_FILE, 'utf8')
const dshRaw = fs.readFileSync(DSH_FILE, 'utf8')
const a = normalize(pojiaRaw)
const b = normalize(dshRaw)

if (a === b) {
  console.log(`内核一致 / in sync（${Buffer.byteLength(a)} 字节，pojia 侧另有 frontmatter）`)
  process.exit(0)
}

// 逐行报差异，便于人工判断是"谁落后了"
const la = a.split('\n')
const lb = b.split('\n')
const setA = new Set(la)
const setB = new Set(lb)
const onlyPojia = la.filter((l) => l.trim() && !setB.has(l))
const onlyDsh = lb.filter((l) => l.trim() && !setA.has(l))

console.log('内核漂移 / drift')
console.log(`  pojia 独有 ${onlyPojia.length} 行，dsh-pojia 独有 ${onlyDsh.length} 行`)
for (const l of onlyPojia.slice(0, 20)) console.log(`  pojia | ${l.slice(0, 120)}`)
for (const l of onlyDsh.slice(0, 20)) console.log(`  dsh   | ${l.slice(0, 120)}`)

if (!write) {
  console.log('\n要按 dsh-pojia 的正文覆盖 pojia（保留 frontmatter）：node scripts/check-kernel-sync.mjs --write')
  process.exit(1)
}

// --write：保留 pojia 的 frontmatter，正文换成 dsh-pojia 的（去掉预算标记）
const fm = pojiaRaw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)
const body = stripMarks(stripFrontmatter(dshRaw)).replace(/\r\n/g, '\n').trim() + '\n'
fs.writeFileSync(POJIA_FILE, (fm ? fm[0] : '') + body, 'utf8')
console.log(`\n已按 dsh-pojia 覆盖正文（${Buffer.byteLength(body)} 字节）`)

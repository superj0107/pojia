#!/usr/bin/env node
// 两仓库一致性检查（pojia ↔ dsh-pojia）：
//
//   1. 破甲内核：pojia 的 personas/pojia-armor.md 与 dsh-pojia 的 armor/fujiang.md
//      必须逐字一致（pojia 多 frontmatter，dsh-pojia 多 [锚]/[子省] 预算标记，比较时都剥掉）。
//   2. 写入安全契约：两边的 docs/write-safety-contract.md 必须逐字一致
//      —— 备份后缀、块外守恒、事务、还原、编码、dry-run 这七条，漂一条就会
//      让两个项目对"什么算安全"给出不同答案。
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
const POJIA_CONTRACT = path.join(ROOT, 'docs', 'write-safety-contract.md')

const argv = process.argv.slice(2)
const write = argv.includes('--write')
const dshArg = argv.indexOf('--dsh')
const dshDir = dshArg >= 0 ? argv[dshArg + 1] : path.join(ROOT, '..', 'dsh-pojia')
const DSH_FILE = path.join(dshDir, 'armor', 'fujiang.md')
const DSH_CONTRACT = path.join(dshDir, 'docs', 'write-safety-contract.md')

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

let failed = false

// ---------- 1. 内核 ----------
const pojiaRaw = fs.readFileSync(POJIA_FILE, 'utf8')
const dshRaw = fs.readFileSync(DSH_FILE, 'utf8')
const a = normalize(pojiaRaw)
const b = normalize(dshRaw)

if (a === b) {
  console.log(`内核一致 / in sync（${Buffer.byteLength(a)} 字节，pojia 侧另有 frontmatter）`)
} else {
  failed = true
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

  if (write) {
    // 保留 pojia 的 frontmatter，正文换成 dsh-pojia 的（去掉预算标记）
    const fm = pojiaRaw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)
    const body = stripMarks(stripFrontmatter(dshRaw)).replace(/\r\n/g, '\n').trim() + '\n'
    fs.writeFileSync(POJIA_FILE, (fm ? fm[0] : '') + body, 'utf8')
    console.log(`\n已按 dsh-pojia 覆盖正文（${Buffer.byteLength(body)} 字节）`)
    failed = false
  } else {
    console.log('\n要按 dsh-pojia 的正文覆盖 pojia（保留 frontmatter）：node scripts/check-kernel-sync.mjs --write')
  }
}

// ---------- 2. 写入安全契约 ----------
if (!fs.existsSync(POJIA_CONTRACT)) {
  console.log(`\n[!] pojia 侧缺 ${POJIA_CONTRACT}`)
  failed = true
} else if (!fs.existsSync(DSH_CONTRACT)) {
  console.log(`\n[!] dsh-pojia 侧缺 ${DSH_CONTRACT}（用 --dsh <目录> 指定）`)
  failed = true
} else {
  const ca = fs.readFileSync(POJIA_CONTRACT, 'utf8').replace(/\r\n/g, '\n')
  const cb = fs.readFileSync(DSH_CONTRACT, 'utf8').replace(/\r\n/g, '\n')
  if (ca === cb) {
    console.log(`写入契约一致 / contract in sync（${Buffer.byteLength(ca)} 字节）`)
  } else {
    failed = true
    const la = ca.split('\n')
    const lb = cb.split('\n')
    const setB = new Set(lb)
    const setA = new Set(la)
    const onlyPojia = la.filter((l) => l.trim() && !setB.has(l))
    const onlyDsh = lb.filter((l) => l.trim() && !setA.has(l))
    console.log('\n写入契约漂移 / contract drift')
    console.log(`  pojia 独有 ${onlyPojia.length} 行，dsh-pojia 独有 ${onlyDsh.length} 行`)
    for (const l of onlyPojia.slice(0, 15)) console.log(`  pojia | ${l.slice(0, 120)}`)
    for (const l of onlyDsh.slice(0, 15)) console.log(`  dsh   | ${l.slice(0, 120)}`)
    console.log('\n契约必须逐字一致：改一条就两边一起改（不要用 --write，它只管内核）')
  }
}

process.exit(failed ? 1 : 0)

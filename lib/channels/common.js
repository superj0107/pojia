// 通道公共工具：写入闸、跨通道事务、块外守恒、TOML 单键改写（零依赖）。
//
// 这套东西的由来：apply all 会按顺序写 13 个宿主的配置，中间任何一个抛错，
// 前面写过的就留在半套状态 —— 用户看到「codex 生效了、claude 没生效」，
// 而且不知道从哪退。所以所有写盘统一走 writeGuarded：记台账 → 备份 →
// 原子替换 → 读回逐字校验 → 失败还原；apply/revert 外层再包一层
// rollbackLedger，任一通道写坏就整体退回本次全部写入。
import { readFileSync, writeFileSync, existsSync, renameSync, unlinkSync, copyFileSync, mkdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

export function readText(p) {
  try { return readFileSync(p, "utf8"); } catch { return ""; }
}

export function sha256(text) {
  return createHash("sha256").update(String(text), "utf8").digest("hex");
}

// ---------------- 写入台账（跨通道事务） ----------------
// path -> 首次写入前的原文（原本不存在记 null）
const LEDGER = new Map();

export function ledgerPaths() {
  return [...LEDGER.keys()];
}

export function clearLedger() {
  LEDGER.clear();
}

/** 倒序还原本次所有写入；返回成功退回的路径。 */
export function rollbackLedger() {
  const undone = [];
  const entries = [...LEDGER.entries()].reverse();
  for (const [p, original] of entries) {
    try {
      if (original === null) {
        if (existsSync(p)) unlinkSync(p);
      } else {
        mkdirSync(path.dirname(p), { recursive: true });
        writeFileSync(p, original, "utf8");
      }
      undone.push(p);
    } catch {
      // 回滚失败就留着现场，别把错误吞掉又假装干净
      undone.push(`${p}（回滚失败，请手动检查）`);
    }
  }
  LEDGER.clear();
  return undone;
}

function remember(p) {
  if (LEDGER.has(p)) return;
  LEDGER.set(p, existsSync(p) ? readFileSync(p, "utf8") : null);
}

// ---------------- 预演（dry-run） ----------------
// 预演时写入闸只记录"会写哪个文件、是新建还是覆盖、多少字节"，一个字节都不落盘。
// 这样通道代码完全不用感知预演，apply --dry-run 走的还是同一条真实路径。
let DRY_RUN = false;
export function setDryRun(on) { DRY_RUN = !!on; }
export function isDryRun() { return DRY_RUN; }

// ---------------- 写入闸 ----------------

/** 原子写 + 读回逐字校验。写坏了抛错，外层事务会整体回滚。 */
export function atomicWrite(p, text) {
  mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, text, "utf8");
  try {
    renameSync(tmp, p);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* 临时文件删不掉就算了 */ }
    throw e;
  }
  const back = readFileSync(p, "utf8");
  if (back !== text) throw new Error(`写入校验失败（读回内容与预期不一致）：${p}`);
}

// 备份后缀：两个项目（dsh-pojia / pojia）统一用 .pojia.bak。
// 早期版本用过 .pojia-bak（少一个点），读的时候两个都认，写只用新的。
export const BACKUP_SUFFIX = ".pojia.bak";
const LEGACY_BACKUP_SUFFIX = ".pojia-bak";

/** 找到某个文件的备份（新后缀优先，兼容旧后缀）；没有返回 null。 */
export function findBackup(p) {
  if (typeof p !== "string" || !p) return null;
  if (existsSync(p + BACKUP_SUFFIX)) return p + BACKUP_SUFFIX;
  if (existsSync(p + LEGACY_BACKUP_SUFFIX)) return p + LEGACY_BACKUP_SUFFIX;
  return null;
}

/** 首次写前留 <file>.pojia.bak（不覆盖，保留用户最初那份）。 */
export function backupIfNeeded(p, tag = "") {
  void tag;
  if (!existsSync(p)) return null;
  const existing = findBackup(p);
  if (existing) return existing;
  const bak = p + BACKUP_SUFFIX;
  copyFileSync(p, bak);
  return bak;
}

/**
 * 写文件的标准出口：记台账 → 首次备份 → 原子写 → 读回校验 → 失败还原。
 * 返回 { path, backup, created }，通道把它塞进 apply 结果，revert 才有名单可依。
 */
export function writeGuarded(p, text) {
  // 目标是个目录 / 设备文件时，rename 会给出难懂的 EISDIR —— 提前说人话
  if (existsSync(p) && !statSync(p).isFile()) throw new Error(`目标不是普通文件：${p}`);
  const existed = existsSync(p);
  if (DRY_RUN) {
    return { path: p, backup: null, created: !existed, dryRun: true, bytes: Buffer.byteLength(String(text), "utf8") };
  }
  remember(p);
  const backup = backupIfNeeded(p);
  try {
    atomicWrite(p, text);
  } catch (e) {
    if (backup && existsSync(backup)) {
      try { copyFileSync(backup, p); } catch { /* 还原失败保留现场 */ }
    } else if (!existed && existsSync(p)) {
      try { unlinkSync(p); } catch { /* 同上 */ }
    }
    throw e;
  }
  return { path: p, backup, created: !existed };
}

/**
 * 删文件的标准出口：先记台账（原本有内容就能回滚回来），再删。
 * revert 删注入文件 / 启动器时用它，否则事务回滚救不回来。
 */
export function guardedUnlink(p) {
  if (!existsSync(p)) return null;
  if (DRY_RUN) return { path: p, backup: null, deleted: true, dryRun: true };
  remember(p);
  const backup = backupIfNeeded(p);
  unlinkSync(p);
  return { path: p, backup, deleted: true };
}

// ---------------- 块外守恒 ----------------
// 只被授权改自己那对标记之间；摘块之后剩下的字节必须逐字不变。
// 尾部换行不算差异：追加块时为对齐行首会补一个换行，那是块的一部分。

/** 摘掉所有 begin…end 标记块（含标记行），其余字节原样保留。 */
export function stripManagedBlock(text, begin, end) {
  let out = String(text);
  for (;;) {
    const i = out.indexOf(begin);
    if (i < 0) return out;
    const j = out.indexOf(end, i);
    if (j < 0) return out; // 标记损坏：不动，交给调用方判断
    out = out.slice(0, i) + out.slice(j + end.length);
  }
}

export function outsideFingerprint(text, begin, end) {
  return sha256(stripManagedBlock(text, begin, end).replace(/[\r\n]+$/, ""));
}

/** 写入/替换标记块。块外指纹变了就抛错，绝不带着别人的内容一起改。 */
export function withManagedBlock(text, begin, end, body) {
  const before = outsideFingerprint(text, begin, end);
  let out = stripManagedBlock(text, begin, end);
  if (out.length > 0 && !out.endsWith("\n")) out += "\n";
  out += `${begin}\n${String(body).trim()}\n${end}\n`;
  if (outsideFingerprint(out, begin, end) !== before) {
    throw new Error("块外内容会被改动，已放弃写入");
  }
  return out;
}

/** 摘块。块外指纹变了就抛错。 */
export function withoutManagedBlock(text, begin, end) {
  const before = outsideFingerprint(text, begin, end);
  const out = stripManagedBlock(text, begin, end);
  if (outsideFingerprint(out, begin, end) !== before) {
    throw new Error("块外内容会被改动，已放弃写入");
  }
  return out;
}

/**
 * 还原：备份在、且用户装完之后没动过这份文件 → 用备份逐字还原（连尾部换行都不留痕）；
 * 否则只摘块，保留用户后加的改动。
 */
export function restoreOrStrip(file, begin, end, backup) {
  const current = readText(file);
  const before = outsideFingerprint(current, begin, end);
  if (backup && existsSync(backup)) {
    const bakText = readText(backup);
    if (outsideFingerprint(bakText, begin, end) === before) {
      return stripManagedBlock(bakText, begin, end);
    }
  }
  return withoutManagedBlock(current, begin, end);
}

// ---------------- TOML 单键改写 ----------------
// 不解析整个 TOML，避免引入依赖或改动无关行。

export function setTomlKey(text, key, value) {
  const escaped = String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
  const re = new RegExp(`^${key}\\s*=.*$`, "m");
  const line = `${key} = "${escaped}"`;
  if (re.test(text)) return text.replace(re, line);
  // 追加时不再 TrimEnd：用户文件末尾的空行是人家的内容
  const sep = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
  return `${text}${sep}${line}\n`;
}

export function unsetTomlKey(text, key) {
  const re = new RegExp(`^${key}\\s*=.*\\n?`, "m");
  return text.replace(re, "");
}

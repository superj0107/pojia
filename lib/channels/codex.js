// codex 通道（CLI + 桌面 App 通用）：
// 注入走 ~/.codex/config.toml 的 developer_instructions 三引号块。
// 实测：model_instructions_file 在 codex 0.170+ 的 config.toml 里被忽略，
// 但 developer_instructions 会被读取，且 app-server（桌面 App）读同一份 config，
// 所以这一个键同时覆盖 CLI 与桌面 App。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentPrompt } from "../persona.js";
import { readText, writeGuarded, guardedUnlink, findBackup } from "./common.js";

// 通道元数据（本机实测过）：落点类型 / 生效层 / 是否需重启 / verified
export const meta = Object.freeze({ landing: "tomlKey", layer: "system", needsRestart: true, verified: true });

const MARK = "# >>> pojia developer_instructions (managed) - do not edit inside";
const MARK_END = "# <<< pojia developer_instructions";

function codexHome() { return process.env.CODEX_HOME || path.join(os.homedir(), ".codex"); }
function pojiaHome() { return process.env.POJIA_HOME || path.join(os.homedir(), ".pojia"); }
function configPath() { return path.join(codexHome(), "config.toml"); }
function injectionPath() { return path.join(pojiaHome(), "injections", "codex.md"); }
function backupPath() { return findBackup(configPath()); }

// 把任意文本安全地放进 TOML 多行字面量字符串 '''...'''
// 字面量字符串不做转义，但内容里不能出现 '''。人设正文已确认不含，这里再兜一层。
function toTomlBlock(content) {
  const safe = String(content).replace(/'''/g, "''\u200b'");
  return "'''\n" + MARK + "\n" + safe.replace(/\r\n/g, "\n").trim() + "\n" + MARK_END + "\n'''";
}

/**
 * 匹配已有的 developer_instructions 赋值，四种 TOML 写法都认：
 *   '''多行字面量'''  /  """多行基本串"""  /  "单行基本串"  /  '单行字面量'
 *
 * 为什么必须四种都认：只认 ''' 的时候，用户原本写的 `developer_instructions = "…"`
 * 不会被替换，apply 会**再追加一个同名键** → TOML 重复键 → Codex 起不来。
 * 这是真实踩过的坑，test/adversarial.test.mjs 里有四种写法的回归。
 */
const DEV_INSTR_RE = /^developer_instructions\s*=\s*(?:'''[\s\S]*?'''|"""[\s\S]*?"""|"(?:[^"\\]|\\.)*"|'[^']*')/m;

function replaceDeveloperInstructions(text, block) {
  if (DEV_INSTR_RE.test(text)) return text.replace(DEV_INSTR_RE, "developer_instructions = " + block);
  // 没有该键 → 追加到文件末尾。
  // 这里不再 TrimEnd、也不额外加空行：多出来的分隔空行会让 revert 之后的文件
  // 与原文差一个换行（测试里按字节比就会红）。单换行分隔，删掉键就是原文。
  const sep = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
  return text + sep + "developer_instructions = " + block + "\n";
}

function extractOriginalValue(text) {
  const m = text.match(DEV_INSTR_RE);
  return m ? m[0] : null;
}

export function status() {
  const cfg = readText(configPath());
  const ours = cfg.includes(MARK);
  return {
    channel: "codex",
    installed: ours,
    configPath: configPath(),
    injectionPath: injectionPath(),
    promptFileExists: fs.existsSync(injectionPath()),
    backupExists: !!backupPath(),
    note: "写 config.toml 的 developer_instructions；CLI 与桌面 App 均读取，重启 App 生效",
  };
}

export function apply() {
  const cfgPath = configPath();
  // 没装 codex 不算失败：apply all 时跳过，别把整批回滚
  if (!fs.existsSync(path.dirname(cfgPath))) return { ok: false, skip: true, error: `codex 目录不存在：${path.dirname(cfgPath)}` };
  const text = readText(cfgPath);
  const inj = injectionPath();
  const prompt = currentPrompt();
  const wInj = writeGuarded(inj, prompt + "\n");
  const wCfg = writeGuarded(cfgPath, replaceDeveloperInstructions(text, toTomlBlock(prompt)));
  return { ok: true, channel: "codex", configPath: cfgPath, injectionPath: inj, writes: [wInj, wCfg], note: "重启 Codex 桌面 App 后生效" };
}

export function revert() {
  const cfgPath = configPath();
  const bak = backupPath();
  const current = readText(cfgPath);
  // 优先从备份取回原 developer_instructions 值，只还原这一个键，保留其它改动。
  const writes = [];
  let restored = false;
  if (bak) {
    const orig = extractOriginalValue(readText(bak));
    const next = orig
      ? current.replace(DEV_INSTR_RE, orig)
      // 原来没有该键 → 移除我们加的
      : current.replace(new RegExp(DEV_INSTR_RE.source + "\\n?", "m"), "");
    writes.push(writeGuarded(cfgPath, next));
    fs.unlinkSync(bak);
    restored = true;
  } else if (current.includes(MARK)) {
    writes.push(writeGuarded(cfgPath, current.replace(new RegExp(DEV_INSTR_RE.source + "\\n?", "m"), "")));
    restored = true;
  }
  const wInj = guardedUnlink(injectionPath());
  if (wInj) writes.push(wInj);
  return { ok: restored, skip: !restored, channel: "codex", restored, writes, note: restored ? "已还原 developer_instructions" : "无需还原" };
}

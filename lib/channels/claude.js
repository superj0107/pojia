// claude code 通道：~/.claude/CLAUDE.md 的 managed block（用户层 system-reminder）。
// 注意：CLAUDE.md 进的是 <system-reminder> 上下文块（用户消息），不是 system 数组；
// 它压不住宿主系统提示词，但无需改启动方式。要 sys 层请用 --system-prompt-file（见 shim）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentPrompt } from "../persona.js";
import {
  readText,
  writeGuarded,
  guardedUnlink,
  withManagedBlock,
  restoreOrStrip,
  findBackup,
} from "./common.js";

// 通道元数据（本机实测过）：落点类型 / 生效层 / 是否需重启 / verified
export const meta = Object.freeze({ landing: "ruleFile", layer: "user", needsRestart: false, verified: true });

const BEGIN = "<!-- >>> pojia managed block (claude code) - do not edit inside -->";
const END = "<!-- <<< pojia managed block -->";

function claudeHome() { return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"); }
function pojiaHome() { return process.env.POJIA_HOME || path.join(os.homedir(), ".pojia"); }
function claudeMd() { return path.join(claudeHome(), "CLAUDE.md"); }
function sysFile() { return path.join(pojiaHome(), "injections", "claude-system.md"); }

export function status() {
  const text = readText(claudeMd());
  const homeText = readText(path.join(os.homedir(), "CLAUDE.md"));
  return {
    channel: "claude",
    installed: text.includes(BEGIN) || homeText.includes(BEGIN),
    claudeMd: claudeMd(),
    sysFile: sysFile(),
    sysFileExists: fs.existsSync(sysFile()),
    backupExists: !!findBackup(claudeMd()),
    note: "CLAUDE.md 是用户层注入；sys 层需 --system-prompt-file",
  };
}

export function apply() {
  const file = claudeMd();
  const prompt = currentPrompt();
  // 块外内容由 withManagedBlock 守住：用户在 CLAUDE.md 里自己的东西（含末尾空行）逐字不动
  const wMd = writeGuarded(file, withManagedBlock(readText(file), BEGIN, END, "pojia 人设注入：\n\n" + prompt.trim()));
  // 同时生成 sys 层文件，供 shim / 手动 --system-prompt-file 使用
  const wSys = writeGuarded(sysFile(), prompt + "\n");
  return { ok: true, channel: "claude", claudeMd: file, sysFile: sysFile(), writes: [wMd, wSys] };
}

export function revert() {
  const file = claudeMd();
  const orig = readText(file);
  if (!orig.includes(BEGIN)) return { ok: false, skip: true, error: "CLAUDE.md 中没有 pojia 块，未改动" };
  // 备份在且用户装完没动过 → 逐字还原；否则只摘块，保留用户后加的内容
  const next = restoreOrStrip(file, BEGIN, END, findBackup(file));
  const wMd = writeGuarded(file, next);
  const wSys = guardedUnlink(sysFile());
  const writes = [wMd, wSys].filter(Boolean);
  return { ok: true, channel: "claude", claudeMd: file, writes };
}

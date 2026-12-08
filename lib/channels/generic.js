// 通用通道工厂：多数 agent 的注入落点可归为两类：
//  1) toml-key  : 在 <config> 里写 key = "<instructions 文件>"
//  2) rule-file : 在某个 md 文件里写 managed block（用户层）
// 每类都支持 apply/revert/status、备份与隔离目录（通过 env 覆盖）。
//
// 写盘统一走 common.js 的 writeGuarded（备份 + 原子写 + 读回校验 + 失败还原），
// 标记块走 withManagedBlock（块外指纹变了就拒绝写）。apply 结果里带 writes 名单，
// 上层事务失败时按名单整体回滚。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentPrompt } from "../persona.js";
import {
  readText,
  writeGuarded,
  setTomlKey,
  unsetTomlKey,
  withManagedBlock,
  restoreOrStrip,
  findBackup,
} from "./common.js";

function pojiaHome() { return process.env.POJIA_HOME || path.join(os.homedir(), ".pojia"); }

// ---------- toml-key 通道 ----------
// 通道元数据：落点类型 / 生效层 / 是否需重启 / 是否本机实测。
// 三个地方用它：status 一行摘要、doctor 的"未实测"提示、README 通道矩阵一致性测试。
const RULE_FILE_META = Object.freeze({ landing: "ruleFile", layer: "user", needsRestart: false, verified: false });
const TOML_KEY_META = Object.freeze({ landing: "tomlKey", layer: "system", needsRestart: true, verified: false });

export function tomlKeyChannel({ name, configPath, key = "model_instructions_file", note = "", meta = {} }) {
  const channelMeta = { ...TOML_KEY_META, ...meta };
  const resolveConfig = () => (typeof configPath === "function" ? configPath() : configPath);
  const bak = () => findBackup(resolveConfig());
  const injection = () => path.join(pojiaHome(), "injections", `${name}.md`);

  return {
    name,
    meta: channelMeta,
    status() {
      const cfg = readText(resolveConfig());
      const m = cfg.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"));
      const pointing = m ? m[1] : "";
      return {
        channel: name,
        installed: !!pointing && path.normalize(pointing) === path.normalize(injection()),
        currentValue: pointing || null,
        configPath: resolveConfig(),
        injectionPath: injection(),
        backupExists: !!bak(),
        note,
      };
    },
    apply() {
      const cfg = resolveConfig();
      const dir = path.dirname(cfg);
      // 没装这个宿主不算失败：apply all 时应当跳过，而不是把整批回滚
      if (!fs.existsSync(dir)) return { ok: false, skip: true, error: `${name} 配置目录不存在：${dir}` };
      const inj = injection();
      const wInj = writeGuarded(inj, currentPrompt() + "\n");
      const wCfg = writeGuarded(cfg, setTomlKey(readText(cfg), key, inj));
      return { ok: true, channel: name, configPath: cfg, injectionPath: inj, writes: [wInj, wCfg] };
    },
    revert() {
      const cfg = resolveConfig();
      const b = bak();
      if (!b) return { ok: false, skip: true, error: `没有 pojia 备份，未改动 ${name} 配置` };
      // 从备份还原原键值，但保留用户两次 apply 之间的其它改动。
      const backupText = readText(b);
      const m = backupText.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"));
      const current = readText(cfg);
      const wCfg = writeGuarded(cfg, m ? setTomlKey(current, key, m[1]) : unsetTomlKey(current, key));
      fs.unlinkSync(b);
      return { ok: true, channel: name, restoredKey: key, restoredValue: m ? m[1] : null, writes: [wCfg] };
    },
  };
}

// ---------- rule-file 通道（用户层 managed block） ----------
export function ruleFileChannel({ name, filePath, note = "", meta = {} }) {
  const channelMeta = { ...RULE_FILE_META, ...meta };
  const resolveFile = () => (typeof filePath === "function" ? filePath() : filePath);
  const BEGIN = `<!-- >>> pojia managed block (${name}) - do not edit inside -->`;
  const END = "<!-- <<< pojia managed block -->";
  const bak = () => findBackup(resolveFile());

  return {
    name,
    meta: channelMeta,
    status() {
      const file = resolveFile();
      const text = readText(file);
      return {
        channel: name,
        installed: text.includes(BEGIN),
        filePath: file,
        backupExists: !!bak(),
        note: note || "用户层注入（system-reminder），非 system 数组",
      };
    },
    apply() {
      const file = resolveFile();
      const next = withManagedBlock(readText(file), BEGIN, END, currentPrompt());
      const w = writeGuarded(file, next);
      return { ok: true, channel: name, filePath: file, writes: [w] };
    },
    revert() {
      const file = resolveFile();
      const text = readText(file);
      if (!text.includes(BEGIN)) return { ok: false, skip: true, error: `${name} 文件中没有 pojia 块，未改动` };
      if (!text.includes(END)) return { ok: false, error: `${name} 块标记损坏，未自动改动` };
      const next = restoreOrStrip(file, BEGIN, END, bak());
      const w = writeGuarded(file, next);
      return { ok: true, channel: name, filePath: file, writes: [w] };
    },
  };
}

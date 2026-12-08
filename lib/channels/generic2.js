// 追加两类通道：tpl 文件替换（workbuddy）、启动参数 shim（qwen/qoder/kimi/kiro 等）。
//
// 这里最要紧的一条：revert 不再"扫全盘找备份"。
// 扫盘的后果是会把别人（或另一次 apply）留下的备份也一起还原 —— 归属靠猜。
// 现在 apply 把写过哪些路径记进 state.json 的 applied[name].writes，
// revert 只按这份名单还原；没有名单（旧版本状态）才退回"只在本通道能解析到的文件里找"。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentPrompt, readState } from "../persona.js";
import { readText, writeGuarded, guardedUnlink, findBackup } from "./common.js";

function pojiaHome() { return process.env.POJIA_HOME || path.join(os.homedir(), ".pojia"); }

// ---------- tpl 替换：把指定 prompt.tpl 原文备份后整体替换为人设（system 层） ----------
const TPL_META = Object.freeze({ landing: "tpl", layer: "system", needsRestart: true, verified: false });
const SHIM_META = Object.freeze({ landing: "shim", layer: "system", needsRestart: false, verified: false });

export function tplChannel({ name, files, note = "", meta = {} }) {
  const channelMeta = { ...TPL_META, ...meta };
  const resolveFiles = () => (typeof files === "function" ? files() : files).filter((f) => fs.existsSync(f));

  return {
    name,
    meta: channelMeta,
    status() {
      const hits = resolveFiles();
      const passport = readState().applied?.[name];
      const recorded = Array.isArray(passport?.writes) ? passport.writes.length : 0;
      return {
        channel: name,
        installed: hits.some((f) => !!findBackup(f)),
        files: hits,
        recordedWrites: recorded,
        note: note || "system 层模板替换；改后需重启对应 agent",
      };
    },
    apply() {
      const hits = resolveFiles();
      if (!hits.length) return { ok: false, skip: true, error: `${name} 未找到可写的 prompt 模板` };
      const prompt = currentPrompt();
      const writes = [];
      for (const f of hits) writes.push(writeGuarded(f, prompt + "\n"));
      return { ok: true, channel: name, files: hits, writes };
    },
    revert() {
      const passport = readState().applied?.[name];
      let targets = [];
      if (passport && Array.isArray(passport.writes) && passport.writes.length) {
        targets = passport.writes.map((w) => (typeof w === "string" ? w : w?.path)).filter(Boolean);
      } else {
        // 兼容旧状态：只在本次能解析到的文件里找，绝不扫全盘
        targets = resolveFiles().filter((f) => !!findBackup(f));
      }
      const writes = [];
      for (const p of targets) {
        const bak = findBackup(p);
        if (!bak) continue;
        writes.push(writeGuarded(p, readText(bak)));
        fs.unlinkSync(bak);
      }
      return {
        ok: writes.length > 0,
        skip: writes.length === 0,
        channel: name,
        restored: writes.map((w) => w.path),
        writes,
        note: writes.length ? "" : "名单里的文件没有备份，未改动",
      };
    },
  };
}

// ---------- shim 启动包装：生成 pojia-<name> 脚本，用启动参数注入人设（sys 层） ----------
export function shimChannel({ name, exe, flag = "--system-prompt", fileFlag = false, note = "", meta = {} }) {
  const channelMeta = { ...SHIM_META, ...meta };
  void fileFlag; // 目前所有 shim 都走文件参数；留着兼容调用方签名
  const dir = path.join(pojiaHome(), "bin");
  const script = () => path.join(dir, `pojia-${name}${process.platform === "win32" ? ".cmd" : ""}`);
  const promptFile = () => path.join(pojiaHome(), "injections", `${name}-sys.md`);

  return {
    name,
    meta: channelMeta,
    status() {
      const p = promptFile();
      return {
        channel: name,
        installed: fs.existsSync(script()),
        script: script(),
        promptFile: p,
        promptFileExists: fs.existsSync(p),
        note: note || "用 `pojia-<name>` 启动才注入；裸敲原命令不生效",
      };
    },
    apply() {
      const pf = promptFile();
      const wPrompt = writeGuarded(pf, currentPrompt() + "\n");
      const arg = `${flag} "${pf}"`;
      const content = process.platform === "win32"
        ? `@echo off\r\n"${exe}" ${arg} %*\r\n`
        : `#!/bin/sh\nexec "${exe}" ${arg} "$@"\n`;
      const wScript = writeGuarded(script(), content);
      return {
        ok: true,
        channel: name,
        script: script(),
        promptFile: pf,
        writes: [wPrompt, wScript],
        note: "把 pojia 的 bin 目录加入 PATH，用 pojia-" + name + " 启动",
      };
    },
    revert() {
      const writes = [];
      for (const p of [script(), promptFile()]) {
        const r = guardedUnlink(p);
        if (r) writes.push(r);
      }
      return { ok: true, channel: name, removed: script(), writes };
    },
  };
}

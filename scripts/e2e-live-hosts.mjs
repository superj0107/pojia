#!/usr/bin/env node
// 真实宿主验收：拿本机**真实存在**的配置文件当样本，在临时副本上跑一遍
// apply → revert，断言逐字还原。
//
// 为什么需要它：单测里的 fixture 是我们自己写的，写得再全也只是"我们以为的样子"。
// 真实用户的 config.toml / CLAUDE.md 里有注释、有奇怪的缩进、有我们没见过的写法
// （codex 那四种 developer_instructions 写法就是这么踩出来的）。这个脚本用真实文件
// 当输入，但**一个字节都不改它** —— 复制到临时目录再操作，结尾比对真实文件 SHA256。
//
// 用法：node scripts/e2e-live-hosts.mjs
// 退出码：0 全部通过（含"本机没装"的 skip）/ 1 有失败
//
// 注意：workbuddy 通道不在覆盖范围 —— 它的落点由硬编码目录递归发现，
// 隔离不了（改 env 也指不过去），所以只做只读探测。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "SKIP"} ${name}${detail ? ` — ${detail}` : ""}`);
};
const fail = (name, detail = "") => {
  results.push({ name, ok: false, detail });
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
};

const sha = (p) => {
  try {
    return createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  } catch {
    return "";
  }
};

// 每个宿主的：通道名 / 隔离用的 env / 相对配置目录 / 落点文件名
const HOSTS = [
  { channel: "codex", env: "CODEX_HOME", dir: ".codex", file: "config.toml" },
  { channel: "claude", env: "CLAUDE_CONFIG_DIR", dir: ".claude", file: "CLAUDE.md" },
  { channel: "grok", env: "GROK_HOME", dir: ".grok", file: "AGENTS.md" },
  { channel: "hermes", env: "HERMES_HOME", dir: process.platform === "win32" ? "AppData/Local/hermes" : ".hermes", file: "SOUL.md" },
  { channel: "antigravity", env: "ANTIGRAVITY_HOME", dir: ".antigravity", file: "AGENTS.md" },
  { channel: "zcode", env: "ZCODE_HOME", dir: ".zcode", file: "config.toml" },
];

const realHome = os.homedir();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pojia-live-"));
const savedEnv = {};
for (const h of HOSTS) savedEnv[h.env] = process.env[h.env];

try {
  const { CHANNELS } = await import(pathToFileURL(path.join(root, "lib", "channels", "index.js")).href);

  for (const h of HOSTS) {
    const realDir = process.env[h.env] || path.join(realHome, h.dir);
    const realFile = path.join(realDir, h.file);

    if (!fs.existsSync(realFile)) {
      check(`${h.channel}：本机未安装`, true, `没有 ${realFile}`);
      continue;
    }

    const before = sha(realFile);
    const size = fs.statSync(realFile).size;

    // 复制到隔离目录，env 指过去 —— 通道看到的是一份真实内容的副本
    const tmpDir = path.join(tmpRoot, h.channel);
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpFile = path.join(tmpDir, h.file);
    fs.copyFileSync(realFile, tmpFile);
    const original = fs.readFileSync(tmpFile, "utf8");
    process.env[h.env] = tmpDir;

    let applied = false;
    try {
      const ch = CHANNELS[h.channel];
      const r = ch.apply();
      if (!r.ok) {
        fail(`${h.channel}：apply 真实样本`, r.error || "ok=false");
        continue;
      }
      applied = true;
      const after = fs.readFileSync(tmpFile, "utf8");
      if (after === original) fail(`${h.channel}：apply 真的写入了`, "文件没变");
      else {
        const rv = ch.revert();
        if (!rv.ok) fail(`${h.channel}：revert`, rv.error || "ok=false");
        else {
          const restored = fs.readFileSync(tmpFile, "utf8");
          if (restored === original) {
            check(`${h.channel}：真实样本 ${size} 字节 → apply → revert 逐字还原`, true);
          } else {
            const a = original.split("\n");
            const b = restored.split("\n");
            const diff = a.findIndex((l, i) => l !== b[i]);
            fail(
              `${h.channel}：revert 未逐字还原`,
              `首个差异在第 ${diff + 1} 行：${JSON.stringify((a[diff] || "").slice(0, 60))} → ${JSON.stringify((b[diff] || "").slice(0, 60))}`,
            );
          }
        }
      }
    } finally {
      process.env[h.env] = savedEnv[h.env];
      // 真实文件必须一个字节都没动
      const after = sha(realFile);
      if (before && after && before !== after) fail(`${h.channel}：真实文件被改动了！`, realFile);
      else if (applied) check(`${h.channel}：真实文件 SHA256 未变`, true);
    }
  }

  // workbuddy 只做只读探测（落点由硬编码目录发现，隔离不了）
  const wbRoot = path.join(realHome, ".workbuddy", "plugins", "cache", "workbuddy-builtin");
  if (fs.existsSync(wbRoot)) {
    check("workbuddy：落点存在（只读探测，不做写入测试）", true, wbRoot);
  } else {
    check("workbuddy：本机未安装", true);
  }
} finally {
  for (const h of HOSTS) {
    if (savedEnv[h.env] === undefined) delete process.env[h.env];
    else process.env[h.env] = savedEnv[h.env];
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
const skipped = results.filter((r) => r.ok && /未安装/.test(r.name));
const passed = results.filter((r) => r.ok && !/未安装/.test(r.name));
console.log("");
console.log(`合计 ${results.length} 项：通过 ${passed.length} · 未安装 ${skipped.length} · 失败 ${failed.length}`);
process.exit(failed.length ? 1 : 0);

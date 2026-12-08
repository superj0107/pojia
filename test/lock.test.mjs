// 并发锁：两个 pojia 同时写配置会互相覆盖（读-改-写竞态），revert 与 apply 交错时更糟。
// 这里测四件事：互斥、释放、陈旧锁回收、正常路径不残留锁文件。
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let tmp;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "pojia-lock-"));
  process.env.POJIA_HOME = path.join(tmp, "ph");
  process.env.CODEX_HOME = path.join(tmp, "codex");
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
  for (const d of ["ph", "codex", "claude"]) mkdirSync(path.join(tmp, d), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

test("互斥：同一把锁第二次拿会超时报错，且报出持锁进程", async () => {
  const { acquireLock } = await import("../lib/lock.js");
  const file = path.join(tmp, "ph", ".apply.lock");
  const first = acquireLock(file);
  try {
    assert.throws(
      () => acquireLock(file, { timeoutMs: 200 }),
      /另一个 pojia 正在写配置.*pid/,
    );
  } finally {
    first.release();
  }
  // 释放后能再拿
  const second = acquireLock(file, { timeoutMs: 200 });
  second.release();
  assert.equal(existsSync(file), false);
});

test("陈旧锁：持有者 pid 已不存在 → 直接回收，不等超时", async () => {
  const { acquireLock } = await import("../lib/lock.js");
  const file = path.join(tmp, "ph", ".apply.lock");
  writeFileSync(file, JSON.stringify({ pid: 2147483647, host: "ghost", at: new Date().toISOString() }), "utf8");
  const started = Date.now();
  const lock = acquireLock(file, { timeoutMs: 5000 });
  assert.ok(Date.now() - started < 2000, "回收陈旧锁不该等到超时");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, process.pid);
  lock.release();
});

test("陈旧锁：内容损坏（写了一半就崩）→ 当作陈旧回收", async () => {
  const { acquireLock } = await import("../lib/lock.js");
  const file = path.join(tmp, "ph", ".apply.lock");
  writeFileSync(file, '{"pid": 12', "utf8"); // 半截 JSON
  const lock = acquireLock(file, { timeoutMs: 2000 });
  lock.release();
});

test("陈旧锁：超过 staleMs 也回收（防 pid 被系统复用）", async () => {
  const { acquireLock } = await import("../lib/lock.js");
  const file = path.join(tmp, "ph", ".apply.lock");
  // 写一个"活着但太老"的锁：pid 用当前进程（活着），靠 staleMs 判陈旧
  writeFileSync(file, JSON.stringify({ pid: process.pid, host: "x", at: "2000-01-01T00:00:00.000Z" }), "utf8");
  const old = Date.now() - 10 * 60 * 1000;
  // 把 mtime 拨老，模拟长时间持锁
  const fs = await import("node:fs");
  fs.utimesSync(file, new Date(old), new Date(old));
  const lock = acquireLock(file, { timeoutMs: 2000, staleMs: 60000 });
  lock.release();
});

test("apply 正常结束后不残留锁文件", async () => {
  const run = await import("../lib/run.js");
  const { lockPath } = await import("../lib/lock.js");
  const cfg = path.join(process.env.CODEX_HOME, "config.toml");
  writeFileSync(cfg, 'model = "m"\n');
  run.applyChannels("codex");
  assert.equal(existsSync(lockPath(process.env.POJIA_HOME)), false, "锁必须在 finally 里释放");
  // 失败路径也不能留锁
  writeFileSync(cfg, 'model = "m"\n');
  const bad = { broken: { name: "broken", apply: () => { throw new Error("boom"); }, revert: () => ({ ok: true }) } };
  assert.throws(() => run.applyChannels("all", bad), /apply 失败/);
  assert.equal(existsSync(lockPath(process.env.POJIA_HOME)), false, "抛错后锁也必须释放");
});

test("预演不拿锁（不会因为别人在写而被挡住）", async () => {
  const run = await import("../lib/run.js");
  const { acquireLock, lockPath } = await import("../lib/lock.js");
  const cfg = path.join(process.env.CODEX_HOME, "config.toml");
  writeFileSync(cfg, 'model = "m"\n');
  const held = acquireLock(lockPath(process.env.POJIA_HOME));
  try {
    const res = run.applyChannels("codex", undefined, { dryRun: true });
    assert.equal(res[0].ok, true, "预演应当照常工作（它不写盘）");
  } finally {
    held.release();
  }
});

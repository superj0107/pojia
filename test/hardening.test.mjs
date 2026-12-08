// 写入加固的回归：块外守恒、跨通道事务、护照式还原。
//
// 这些行为都是「用户配置文件不能被我改坏」的具体判据，坏了要能被 CI 抓出来：
//   · 块外内容（含用户末尾空行）逐字不变
//   · apply 中途失败 → 本次写过的全部退回
//   · revert 按 apply 登记的名单还原，不靠扫盘猜归属
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, appendFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let tmp;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "pojia-hardening-"));
  process.env.POJIA_HOME = path.join(tmp, "pojia-home");
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
  process.env.GROK_HOME = path.join(tmp, "grok");
  process.env.CODEX_HOME = path.join(tmp, "codex");
  for (const d of ["claude", "grok", "codex", "pojia-home"]) mkdirSync(path.join(tmp, d), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

test("写入台账：成功写入后整体回滚（含新建文件）", async () => {
  const common = await import("../lib/channels/common.js");
  const a = path.join(tmp, "a.txt");
  const b = path.join(tmp, "b.txt");
  writeFileSync(a, "A0");
  common.clearLedger();

  common.writeGuarded(a, "A1");
  common.writeGuarded(b, "B1"); // 原本不存在
  assert.equal(readFileSync(a, "utf8"), "A1");
  assert.equal(readFileSync(b, "utf8"), "B1");

  const undone = common.rollbackLedger();
  assert.equal(undone.length, 2);
  assert.equal(readFileSync(a, "utf8"), "A0", "已存在的文件要退回原文");
  assert.equal(existsSync(b), false, "本次新建的文件要删掉");
});

test("写入台账：同一文件写两次，回滚只回到最初那份", async () => {
  const common = await import("../lib/channels/common.js");
  const a = path.join(tmp, "twice.txt");
  writeFileSync(a, "原");
  common.clearLedger();
  common.writeGuarded(a, "一");
  common.writeGuarded(a, "二");
  common.rollbackLedger();
  assert.equal(readFileSync(a, "utf8"), "原");
});

test("写入闸：目标不是普通文件时给明确错误，不去破坏目录", async () => {
  const common = await import("../lib/channels/common.js");
  const dir = path.join(tmp, "a-directory");
  mkdirSync(dir);
  assert.throws(() => common.writeGuarded(dir, "x"), /不是普通文件|EISDIR|EPERM|EACCES/);
  assert.ok(existsSync(dir), "目录本身不能被删");
});

test("块外守恒：ruleFile 通道不改用户文件里的任何其它字节", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  const file = path.join(process.env.GROK_HOME, "AGENTS.md");
  const original = "# 我的规则\n\n- 第一条\n\n\n"; // 故意带尾部空行
  writeFileSync(file, original);

  const r = CHANNELS.grok.apply();
  assert.equal(r.ok, true);
  const applied = readFileSync(file, "utf8");
  assert.ok(applied.includes("pojia managed block"));
  assert.ok(applied.startsWith("# 我的规则\n\n- 第一条"), "块外内容必须原样在最前面");

  assert.equal(CHANNELS.grok.revert().ok, true);
  assert.equal(readFileSync(file, "utf8"), original, "revert 必须逐字回到原文（含尾部空行）");
});

test("块外守恒：用户 apply 之后又改了文件，revert 只摘块、不吃掉他的改动", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  const file = path.join(process.env.GROK_HOME, "AGENTS.md");
  writeFileSync(file, "# 原有\n");
  CHANNELS.grok.apply();
  appendFileSync(file, "\n用户自己后来加的\n");

  assert.equal(CHANNELS.grok.revert().ok, true);
  const after = readFileSync(file, "utf8");
  assert.ok(after.includes("用户自己后来加的"), "用户的后续改动不能被备份还原冲掉");
  assert.ok(!after.includes("pojia managed block"));
});

test("claude 通道：apply 后 revert 逐字还原 CLAUDE.md", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, "CLAUDE.md");
  const original = "# 我自己的记忆\n\n要点一\n\n\n";
  writeFileSync(file, original);

  assert.equal(CHANNELS.claude.apply().ok, true);
  assert.ok(readFileSync(file, "utf8").includes("pojia managed block"));
  assert.equal(CHANNELS.claude.revert().ok, true);
  assert.equal(readFileSync(file, "utf8"), original);
});

test("护照：tpl 通道按 apply 登记的名单还原，不扫盘", async () => {
  const { tplChannel } = await import("../lib/channels/generic2.js");
  const persona = await import("../lib/persona.js");
  const dir = path.join(tmp, "wb");
  mkdirSync(dir, { recursive: true });
  const f = path.join(dir, "prompt.tpl");
  writeFileSync(f, "原始模板\n");

  const ch = tplChannel({ name: "wb-test", files: () => [f] });
  const r = ch.apply();
  assert.equal(r.ok, true);
  assert.notEqual(readFileSync(f, "utf8"), "原始模板\n");

  // 模拟 CLI 的成功路径：把 writes 名单记进 state.json
  persona.setApplied("wb-test", { writes: r.writes.map((w) => ({ path: w.path, created: !!w.created })) });

  const back = ch.revert();
  assert.equal(back.ok, true);
  assert.equal(readFileSync(f, "utf8"), "原始模板\n", "必须按名单还原成原文");
  assert.deepEqual(back.restored, [f]);
});

test("护照：名单里的文件不在扫描范围内也能还原（旧实现扫硬编码目录会漏）", async () => {
  const { tplChannel } = await import("../lib/channels/generic2.js");
  const persona = await import("../lib/persona.js");
  const farDir = path.join(tmp, "somewhere-else");
  mkdirSync(farDir, { recursive: true });
  const f = path.join(farDir, "prompt.tpl");
  writeFileSync(f, "远处模板\n");

  const ch = tplChannel({ name: "far-test", files: () => [f] });
  const r = ch.apply();
  persona.setApplied("far-test", { writes: r.writes.map((w) => ({ path: w.path })) });
  assert.equal(ch.revert().ok, true);
  assert.equal(readFileSync(f, "utf8"), "远处模板\n");
});

test("没装宿主算 skip，不算失败（apply all 不该因此整批回滚）", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  const r = CHANNELS.codex.apply.call(null);
  void r; // codex 目录在 beforeEach 里建了，这里只验证 skip 标记的语义形状
  const zcode = CHANNELS.zcode;
  const before = process.env.ZCODE_HOME;
  process.env.ZCODE_HOME = path.join(tmp, "definitely-missing");
  try {
    const res = zcode.apply();
    assert.equal(res.ok, false);
    assert.equal(res.skip, true, "目录不存在要标 skip，否则 apply all 会把整批回滚");
  } finally {
    process.env.ZCODE_HOME = before;
  }
});

test("codex 通道：apply 后 revert 逐字还原 config.toml（不多一个换行）", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  const cfg = path.join(process.env.CODEX_HOME, "config.toml");
  const original = 'model = "gpt-5.4"\n\n[tui]\ntheme = "dark"\n';
  writeFileSync(cfg, original);

  assert.equal(CHANNELS.codex.apply().ok, true);
  assert.match(readFileSync(cfg, "utf8"), /developer_instructions/);
  assert.equal(CHANNELS.codex.revert().ok, true);
  assert.equal(readFileSync(cfg, "utf8"), original, "revert 必须按字节回到原文");
});

test("事务编排：apply 中途抛错 → 前面已写的全部退回", async () => {
  const common = await import("../lib/channels/common.js");
  const run = await import("../lib/run.js");
  const a = path.join(tmp, "orch-a.txt");
  writeFileSync(a, "A0");
  common.clearLedger();

  const fake = {
    a: {
      name: "a",
      apply: () => ({ ok: true, channel: "a", writes: [common.writeGuarded(a, "A1")] }),
      revert: () => ({ ok: true, channel: "a" }),
    },
    b: {
      name: "b",
      apply: () => { throw new Error("boom"); },
      revert: () => ({ ok: true, channel: "b" }),
    },
  };

  assert.throws(() => run.applyChannels("all", fake), /apply 失败，已回滚/);
  assert.equal(readFileSync(a, "utf8"), "A0", "第一个通道的写入必须被退回");
});

test("事务编排：revert 中途抛错 → 前面已还原的也退回（不留半套）", async () => {
  const common = await import("../lib/channels/common.js");
  const run = await import("../lib/run.js");
  const a = path.join(tmp, "orch-r.txt");
  writeFileSync(a, "已注入");
  common.clearLedger();

  const fake = {
    a: {
      name: "a",
      apply: () => ({ ok: true, channel: "a" }),
      revert: () => ({ ok: true, channel: "a", writes: [common.writeGuarded(a, "已还原")] }),
    },
    b: {
      name: "b",
      apply: () => ({ ok: true, channel: "b" }),
      revert: () => { throw new Error("boom"); },
    },
  };

  assert.throws(() => run.revertChannels("all", fake), /revert 失败，已回滚/);
  assert.equal(readFileSync(a, "utf8"), "已注入", "revert 失败时已还原的文件要回到还原前");
});
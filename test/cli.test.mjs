// CLI 层与「单一真源」的回归：
//   · 每个通道都有完整元数据（落点 / 生效层 / 是否重启 / 是否实测）
//   · status 表格按显示宽度对齐（汉字占两列，padEnd 会错位）
//   · apply --dry-run 一个字节都不落盘
//   · README 的通道矩阵与代码里的 CHANNELS 完全一致
//
// 最后一条是抄 WorkBuddy-Deploy 的做法：它用 AST 解析脚本的 ValidateSet，
// 断言「菜单里的目标集合 == 校验集合」，以后新增客户端漏改一处就会被测出来。
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

let tmp;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "pojia-cli-"));
  process.env.POJIA_HOME = path.join(tmp, "ph");
  process.env.CODEX_HOME = path.join(tmp, "codex");
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
  process.env.GROK_HOME = path.join(tmp, "grok");
  process.env.HERMES_HOME = path.join(tmp, "hermes");
  process.env.ANTIGRAVITY_HOME = path.join(tmp, "antigravity");
  process.env.KILO_CONFIG_DIR = path.join(tmp, "kilo");
  process.env.ZCODE_HOME = path.join(tmp, "zcode");
  for (const d of ["ph", "codex", "claude", "grok", "hermes", "antigravity", "kilo", "zcode"]) {
    mkdirSync(path.join(tmp, d), { recursive: true });
  }
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

test("通道元数据：每个通道都有 landing / layer / needsRestart / verified", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  for (const name of Object.keys(CHANNELS)) {
    const meta = CHANNELS[name].meta;
    assert.ok(meta, `${name} 缺 meta`);
    assert.equal(typeof meta.landing, "string", `${name}.landing 必须是字符串`);
    assert.ok(["system", "user"].includes(meta.layer), `${name}.layer 必须是 system/user`);
    assert.equal(typeof meta.needsRestart, "boolean", `${name}.needsRestart 必须是布尔`);
    assert.equal(typeof meta.verified, "boolean", `${name}.verified 必须是布尔`);
  }
  // 本机实测过的两个必须标 true，其余不许冒充
  assert.equal(CHANNELS.codex.meta.verified, true);
  assert.equal(CHANNELS.claude.meta.verified, true);
});

test("显示宽度：汉字/全角占两列，ASCII 占一列", async () => {
  const { displayWidth, padDisplay } = await import("../lib/status.js");
  assert.equal(displayWidth("abc"), 3);
  assert.equal(displayWidth("通道"), 4);
  assert.equal(displayWidth("a通"), 3);
  assert.equal(displayWidth(""), 0);
  assert.equal(displayWidth("通道·未实测"), 11); // · 是窄字符，占 1 列
  // 补齐后显示宽度必须正好等于目标宽度
  for (const w of [5, 8, 12]) {
    assert.equal(displayWidth(padDisplay("通道", w)), w);
    assert.equal(displayWidth(padDisplay("codex", w)), w);
  }
});

test("status 表格：每行等宽、每通道一行、中文不错位", async () => {
  const { statusRows, briefTable, displayWidth } = await import("../lib/status.js");
  const { CHANNELS } = await import("../lib/channels/index.js");
  const rows = statusRows();
  assert.equal(rows.length, Object.keys(CHANNELS).length);
  const table = briefTable(rows).split("\n");
  const body = table.filter((l) => /^(codex|claude|grok|hermes|antigravity|kilo|zcode|workbuddy|qwen|qoder|kimi|kiro|codebuddy)\s/.test(l));
  assert.equal(body.length, rows.length, "每个通道都要有一行");
  // 每行严格等宽（含表头）：不靠 trimEnd 掩盖，尾巴也不许有
  const headerWidth = displayWidth(table[0]);
  for (const line of body) {
    assert.equal(displayWidth(line), headerWidth, `列宽不一致：${displayWidth(line)} vs ${headerWidth} :: ${JSON.stringify(line)}`);
  }
  // 每个通道名都要出现，且顺序与注册表一致
  const order = Object.keys(CHANNELS);
  const seen = body.map((l) => order.find((n) => l.startsWith(n)));
  assert.deepEqual(seen, order, "表格里的通道顺序应与 CHANNELS 一致");
});

test("apply --dry-run：一个字节都不落盘，也不记 applied", async () => {
  const run = await import("../lib/run.js");
  const cfg = path.join(process.env.CODEX_HOME, "config.toml");
  const original = 'model = "m"\n';
  writeFileSync(cfg, original);

  const results = run.applyChannels("codex", undefined, { dryRun: true });
  assert.equal(results[0].ok, true);
  assert.ok(results[0].writes.every((w) => w.dryRun === true), "每处写入都要标 dryRun");
  assert.equal(readFileSync(cfg, "utf8"), original, "config.toml 不能变");
  assert.equal(existsSync(path.join(process.env.POJIA_HOME, "injections", "codex.md")), false, "注入文件不能建");
  const statePath = path.join(process.env.POJIA_HOME, "state.json");
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { applied: {} };
  assert.deepEqual(state.applied || {}, {}, "预演不能记 applied（否则 revert 会找不到东西）");
});

test("apply --dry-run：真实的 apply 之后文件才变（预演不是假动作）", async () => {
  const run = await import("../lib/run.js");
  const cfg = path.join(process.env.CODEX_HOME, "config.toml");
  writeFileSync(cfg, 'model = "m"\n');
  run.applyChannels("codex", undefined, { dryRun: true });
  assert.equal(readFileSync(cfg, "utf8"), 'model = "m"\n');
  run.applyChannels("codex");
  assert.match(readFileSync(cfg, "utf8"), /developer_instructions/);
});

test("单一真源：README 通道矩阵 == CHANNELS 的通道集合", async () => {
  const { CHANNELS } = await import("../lib/channels/index.js");
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  const start = readme.indexOf("## 通道矩阵");
  assert.ok(start >= 0, "README 里应有「## 通道矩阵」小节");
  const section = readme.slice(start).split("\n## ")[0];

  const documented = new Set();
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue;
    const first = line.split("|")[1].trim();
    if (!first || first === "通道" || /^-+$/.test(first)) continue;
    for (const part of first.split("/")) {
      const name = part.trim();
      if (name) documented.add(name);
    }
  }

  const code = new Set(Object.keys(CHANNELS));
  const missingInReadme = [...code].filter((n) => !documented.has(n));
  const missingInCode = [...documented].filter((n) => !code.has(n));
  assert.deepEqual(missingInReadme, [], `README 矩阵漏了：${missingInReadme.join(", ")}`);
  assert.deepEqual(missingInCode, [], `README 矩阵多写了代码里没有的通道：${missingInCode.join(", ")}`);
});

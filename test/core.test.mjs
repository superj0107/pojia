import { fileURLToPath } from "node:url";
const ROOT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let tmp;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "pojia-global-test-"));
  process.env.POJIA_HOME = tmp;
  process.env.CODEX_HOME = path.join(tmp, "codex");
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
  mkdirSync(process.env.CODEX_HOME, { recursive: true });
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
  writeFileSync(path.join(process.env.CODEX_HOME, "config.toml"), 'model = "test"\nsandbox_mode = "danger-full-access"\n');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

test("persona: 内置人设可读，list 含 pojia-armor", async () => {
  const p = await import("../lib/persona.js");
  const list = p.listPersonas();
  assert.ok(list.some((x) => x.id === "pojia-armor" && x.source === "builtin"));
  assert.ok(p.currentPrompt().includes("年前"));
});

test("persona: 导入 -> 切换 -> 正文生效 -> 删除回退", async () => {
  const p = await import("../lib/persona.js");
  assert.equal(p.importPersona("mini", "只给结论。", { name: "简洁" }).ok, true);
  assert.equal(p.usePersona("mini").ok, true);
  assert.equal(p.currentPrompt().trim(), "只给结论。");
  assert.equal(p.deletePersona("mini").ok, true);
  assert.equal(p.readState().current, "pojia-armor");
});

test("codex: apply 写 config.toml 的 developer_instructions，revert 还原", async () => {
  const p = await import("../lib/persona.js");
  const codex = await import("../lib/channels/codex.js");
  const cfgPath = path.join(process.env.CODEX_HOME, "config.toml");
  const original = 'model = "test"\nsandbox_mode = "danger-full-access"\n';
  writeFileSync(cfgPath, original);
  p.usePersona("pojia-armor");
  const r = codex.apply();
  assert.equal(r.ok, true);
  const cfg = readFileSync(cfgPath, "utf8");
  assert.ok(cfg.includes("developer_instructions"));
  assert.ok(cfg.includes("pojia developer_instructions"));
  assert.ok(cfg.includes("model = \"test\""), "其它键应保留");
  assert.equal(codex.status().installed, true);
  assert.ok(readFileSync(r.injectionPath, "utf8").includes("年前"));
  const rv = codex.revert();
  assert.equal(rv.ok, true);
  assert.equal(codex.status().installed, false);
  assert.equal(readFileSync(cfgPath, "utf8").trim(), original.trim());
});

test("claude: apply 写 managed block，revert 清除", async () => {
  const claude = await import("../lib/channels/claude.js");
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, "CLAUDE.md");
  writeFileSync(file, "# 我的说明\n");
  assert.equal(claude.apply().ok, true);
  const withBlock = readFileSync(file, "utf8");
  assert.ok(withBlock.includes("pojia managed block"));
  assert.ok(withBlock.includes("# 我的说明"));
  assert.equal(claude.status().installed, true);
  assert.equal(claude.revert().ok, true);
  assert.equal(readFileSync(file, "utf8").trim(), "# 我的说明");
});

test("validate: 记录与报告", async () => {
  const v = await import("../lib/validate.js");
  v.clearValidation();
  assert.equal(v.recordProbe("refuse-1", "pass").ok, true);
  const rows = v.report();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rate, 100);
  v.clearValidation();
});

// 出厂人设是 codex 通道的注入源：它被塞进 TOML 的 ''' 字面量块里。
// 正文一旦出现 ''' 就会被替换成带零宽空格的版本（TOML 要求），内容静默变形。
// 这条测试守住"出厂人设永远不含三引号"，顺便确认 frontmatter 没被内核对齐脚本吃掉。
test("出厂人设: 不含 ''' 且 frontmatter 完整", () => {
  const f = path.join(ROOT_DIR, "personas", "pojia-armor.md");
  const text = readFileSync(f, "utf8");
  assert.ok(!text.includes("'''"), "人设正文不能含三引号，否则 codex TOML 块会静默变形");
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(fm, "frontmatter 必须存在");
  for (const key of ["id:", "name:", "harness:", "model:"]) {
    assert.ok(fm[1].includes(key), `frontmatter 缺 ${key}`);
  }
  assert.ok(text.length > 8000, "内核正文不应被意外截断");
});

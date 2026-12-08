#!/usr/bin/env node
// pojia — 全局多 Agent 人设与行为编排（自实现通道，不依赖 agent-purge）。
import * as persona from "../lib/persona.js";
import * as validate from "../lib/validate.js";
import { CHANNELS, ROADMAP, EXCLUDED } from "../lib/channels/index.js";
import { channelNames, applyChannels, revertChannels } from "../lib/run.js";
import { statusRows, briefTable } from "../lib/status.js";
import { buildDoctor, doctorText } from "../lib/doctor.js";

function help() {
  return `pojia — 一份人设，多宿主投放

用法:
  pojia persona list                  列出人设
  pojia persona use <id>              切换当前人设
  pojia persona show                  查看当前人设正文
  pojia persona import <id> <正文>     导入/新建人设
  pojia persona delete <id>           删除用户人设

  pojia status [--brief]              查看各宿主通道状态（--brief 一行一通道）
  pojia apply [通道|all] [--dry-run]  投放到宿主（默认 all；--dry-run 只报告不落盘）
  pojia revert [通道|all]             撤销投放，恢复原配置
  pojia doctor [--brief]              环境自检（含人设指纹与未收拾的备份）

  pojia validate list                 列出有效性探针
  pojia validate record <id> <pass|fail|skip> [备注]
  pojia validate report               各人设命中率
  pojia validate clear

环境:
  POJIA_HOME   数据目录（默认 ~/.pojia）
  CODEX_HOME   codex 配置目录（默认 ~/.codex）
  CLAUDE_CONFIG_DIR  claude 配置目录（默认 ~/.claude）

许可: CC BY-NC-SA 4.0，非商用。使用见 DISCLAIMER.md。`;
}

function out(value) {
  console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

/** 把 argv 拆成开关与位置参数：`apply codex --dry-run` 两种顺序都认。 */
function parseArgs(args) {
  const flags = args.filter((a) => a.startsWith("-"));
  const positional = args.filter((a) => !a.startsWith("-"));
  return { flags, positional, has: (...names) => names.some((n) => flags.includes(n)) };
}

function personaCommand(args) {
  const { positional } = parseArgs(args);
  const action = positional[0] || "list";
  if (action === "list" || action === "ls") {
    const cur = persona.readState().current;
    const rows = persona.listPersonas().map((p) => `${p.id === cur ? "*" : " "} ${p.id.padEnd(18)} ${p.name} [${p.source}] ${p.description}`);
    return `当前: ${cur}\n${rows.join("\n")}`;
  }
  if (action === "use") return persona.usePersona(positional[1]);
  if (action === "show") {
    const cur = persona.readState().current;
    return { current: cur, bytes: Buffer.byteLength(persona.currentPrompt()), home: persona.homeDir() };
  }
  if (action === "import" || action === "create") return persona.importPersona(positional[1], positional.slice(2).join(" "));
  if (action === "delete" || action === "rm") return persona.deletePersona(positional[1]);
  return help();
}

function validateCommand(args) {
  const { positional } = parseArgs(args);
  const action = positional[0] || "list";
  if (action === "list" || action === "ls") return validate.listProbes(positional[1]);
  if (action === "record") return validate.recordProbe(positional[1], positional[2], positional.slice(3).join(" "));
  if (action === "report") return validate.report();
  if (action === "clear") return validate.clearValidation();
  return help();
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { flags, positional, has } = parseArgs(args);
  try {
    switch (cmd) {
      case "persona":
      case "p": return out(personaCommand(args));
      case "validate":
      case "v": return out(validateCommand(args));

      case "status":
      case "s": {
        const rows = statusRows();
        return out(has("--brief", "-b") ? briefTable(rows) : rows);
      }

      case "apply":
      case "a": {
        const dryRun = has("--dry-run", "-n", "--plan");
        const results = applyChannels(positional[0], CHANNELS, { dryRun });
        if (dryRun) {
          const files = results.flatMap((r) => (r.writes || []).filter((w) => w.dryRun));
          console.error(`[dry-run] 未写入任何文件；本次会动 ${files.length} 个文件（去重后 ${new Set(files.map((f) => f.path)).size} 个）`);
        }
        return out(results);
      }

      case "revert":
      case "r": return out(revertChannels(positional[0]));

      case "doctor": {
        const report = buildDoctor({ roadmap: ROADMAP, excluded: EXCLUDED });
        return out(has("--brief", "-b") ? doctorText(report) : report);
      }

      case "help":
      case "-h":
      case "--help":
      case undefined: return console.log(help());
      default: return console.error(`未知命令: ${cmd}\n\n${help()}`);
    }
  } catch (e) {
    console.error("error:", e && e.message ? e.message : String(e));
    process.exitCode = 1;
  }
}

void channelNames; // 供测试/外部复用，CLI 内部不直接用
main();

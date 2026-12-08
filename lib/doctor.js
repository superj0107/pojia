// doctor：环境自检。回答「装没装 / 注了没 / 注的是哪一版人设 / 有没有没收拾干净的备份」。
//
// 与 status 的分工：status 只看通道当前状态；doctor 把「当前人设指纹」和
// 「apply 时登记的写入名单」也拉进来，能回答「注进去的是不是现在这一版」。
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import { CHANNELS } from "./channels/index.js";
import { statusRows, briefTable } from "./status.js";
import * as persona from "./persona.js";

function personaHash(text) {
  return createHash("sha256").update(String(text), "utf8").digest("hex").slice(0, 12);
}

export function buildDoctor(options = {}) {
  const channels = options.channels || CHANNELS;
  const home = options.home || persona.homeDir();
  const current = options.current || persona.readState().current;
  const prompt = options.prompt ?? persona.currentPrompt();
  const state = persona.readState();
  const rows = statusRows(channels);

  const applied = Object.entries(state.applied || {}).map(([channel, info]) => ({
    channel,
    at: info.at || null,
    injection: info.injection || "",
    writes: Array.isArray(info.writes) ? info.writes.length : 0,
  }));

  // 有备份但没注入：上次可能没收拾干净（或用户自己回滚了一半）
  const leftovers = rows
    .filter((r) => r.backup === "有" && r.state !== "已注入")
    .map((r) => r.channel);

  const unverified = rows.filter((r) => !r.verified).map((r) => r.channel);
  const injected = rows.filter((r) => r.state === "已注入").map((r) => r.channel);

  return {
    ok: leftovers.length === 0,
    home,
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    host: os.hostname(),
    persona: {
      current,
      bytes: Buffer.byteLength(prompt, "utf8"),
      hash: personaHash(prompt),
      count: persona.listPersonas().length,
    },
    channels: rows,
    applied,
    injected,
    unverified,
    leftovers,
    roadmap: options.roadmap || [],
    excluded: options.excluded || [],
    next:
      leftovers.length > 0
        ? `这些通道有备份但当前没注入：${leftovers.join(", ")} —— 要么 pojia apply <通道> 重新注入，要么 pojia revert <通道> 清干净`
        : injected.length === 0
          ? "还没有通道被注入：pojia apply codex（或 apply all，先看 status --brief 确认落点）"
          : "一切正常",
  };
}

/** 人读版：通道表 + 人设指纹 + 待办。 */
export function doctorText(report) {
  const lines = [];
  lines.push(`pojia doctor · ${report.platform} · node ${report.node}`);
  lines.push(`home ${report.home}`);
  lines.push(
    `人设 ${report.persona.current} · ${report.persona.bytes} 字节 · 指纹 ${report.persona.hash}`
      + `（可选 ${report.persona.count} 个）`,
  );
  lines.push("");
  lines.push(briefTable(report.channels));
  if (report.applied.length) {
    lines.push("");
    lines.push("apply 登记（revert 只按这份名单还原）：");
    for (const a of report.applied) {
      lines.push(`  ${a.channel} · ${a.writes} 个文件${a.at ? ` · ${a.at}` : ""}`);
    }
  }
  if (report.leftovers.length) {
    lines.push("");
    lines.push(`[!] 有备份但没注入：${report.leftovers.join(", ")}`);
  }
  lines.push("");
  lines.push(`下一步 / next: ${report.next}`);
  return lines.join("\n");
}

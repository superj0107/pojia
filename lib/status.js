// status 的两种呈现：JSON（默认，给脚本/CI 读）与一行一通道的表格（给人读）。
//
// 表格必须按**显示宽度**补齐，不能按字符数：控制台是等宽栅格，汉字占两列，
// `String.padEnd` 按字符数补空格必然错位。这套宽度判定是从 WorkBuddy-Deploy
// 部署脚本抄来的（它踩过"中文点阵字体下对不齐"的坑）。
import { CHANNELS } from "./channels/index.js";

/** 一个码点占几列（东亚宽字符 / emoji 占 2）。 */
export function charWidth(cp) {
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}

export function displayWidth(text) {
  let n = 0;
  for (const ch of String(text)) n += charWidth(ch.codePointAt(0));
  return n;
}

/** 按显示宽度右补空格到 width 列（超长不截断，交给调用方保证列宽）。 */
export function padDisplay(text, width) {
  const s = String(text);
  const pad = width - displayWidth(s);
  return pad > 0 ? s + " ".repeat(pad) : s;
}

function stateLabel(row) {
  if (row.installed) return "已注入";
  if (row.skip) return "未装";
  if (row.backupExists) return "有备份";
  return "未注入";
}

/** 把各通道 status() 拉平成一行一条的表格数据。 */
export function statusRows(channels = CHANNELS) {
  const rows = [];
  for (const name of Object.keys(channels)) {
    const ch = channels[name];
    let st = {};
    try {
      st = ch.status() || {};
    } catch (e) {
      rows.push({ channel: name, landing: "-", layer: "-", state: "出错", backup: "-", restart: "-", note: String(e && e.message || e) });
      continue;
    }
    const meta = ch.meta || {};
    const missing = st.skip === true || (st.configPath && st.installed === false && st.currentValue === null && !st.backupExists);
    rows.push({
      channel: name,
      landing: meta.landing || "-",
      layer: meta.layer || "-",
      state: stateLabel({ ...st, skip: missing }),
      backup: st.backupExists ? "有" : "-",
      restart: meta.needsRestart ? "需重启" : "-",
      verified: meta.verified === true,
      note: st.note || meta.note || "",
      raw: st,
    });
  }
  return rows;
}

// 列宽固定，「是否实测」也占一列 —— 这样每行严格等宽，没有尾巴。
// 尾巴（"· 未实测"）会让每行长度不同，等于把对齐这件事交给终端去猜。
const COLS = [
  { key: "channel", title: "通道", width: 12 },
  { key: "landing", title: "落点", width: 9 },
  { key: "layer", title: "生效层", width: 7 },
  { key: "state", title: "状态", width: 7 },
  { key: "backup", title: "备份", width: 5 },
  { key: "restart", title: "重启", width: 7 },
  { key: "verifiedLabel", title: "实测", width: 7 },
];

/** 一行一通道的表格（纯文本，每行严格等宽）。 */
export function briefTable(rows) {
  const view = rows.map((r) => ({ ...r, verifiedLabel: r.verified ? "实测" : "未实测" }));
  const lines = [];
  lines.push(COLS.map((c) => padDisplay(c.title, c.width)).join(" "));
  for (const r of view) {
    lines.push(COLS.map((c) => padDisplay(String(r[c.key] ?? ""), c.width)).join(" "));
  }
  const injected = rows.filter((r) => r.state === "已注入").length;
  const unverified = rows.filter((r) => !r.verified).length;
  lines.push("");
  lines.push(`合计 ${rows.length} 个通道：已注入 ${injected} · 未实测 ${unverified}`);
  lines.push("明细（含落点路径与提示）：pojia status");
  return lines.join("\n");
}

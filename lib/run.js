// apply / revert 的批处理编排。
//
// 为什么单独一层：13 个通道里任何一个写坏，前面的必须一起退回。
// 否则用户看到的是「codex 生效了、claude 没生效」，还找不到从哪退。
// 这里只管编排：通道自己写盘时把台账记在 common.js，失败时整批 rollback。
// 单独成模块是为了能被测试直接调用（CLI 只是薄壳）。
//
// 另外两个进程同时 apply 会互相覆盖（读-改-写竞态），所以整个批次外面套一把
// 文件锁（lib/lock.js）。预演不写盘，不拿锁。
import { CHANNELS } from "./channels/index.js";
import { clearLedger, rollbackLedger, setDryRun } from "./channels/common.js";
import { acquireLock, lockPath } from "./lock.js";
import * as persona from "./persona.js";

export function channelNames(arg, channels = CHANNELS) {
  const names = Object.keys(channels);
  if (!arg || arg === "all") return names;
  if (!channels[arg]) throw new Error(`未知通道 ${arg}（可用 ${names.join("/")}/all）`);
  return [arg];
}

/**
 * 批量投放。
 * opts.dryRun = true 时走完全同一条路径，但写入闸只报告不落盘。
 * opts.lock  = false 时不拿锁（测试用；真实调用一律拿锁）。
 */
export function applyChannels(arg, channels = CHANNELS, opts = {}) {
  const dryRun = !!opts.dryRun;
  const names = channelNames(arg, channels);
  const results = [];
  const lock = dryRun || opts.lock === false ? null : acquireLock(lockPath(persona.homeDir()));
  setDryRun(dryRun);
  try {
    for (const n of names) {
      const r = channels[n].apply();
      results.push(r);
      if (r.skip) continue; // 没装这个宿主：跳过，不算失败
      if (!r.ok) throw new Error(`${n}: ${r.error || "写入失败"}`);
    }
    if (!dryRun) clearLedger();
  } catch (e) {
    const undone = dryRun ? [] : rollbackLedger();
    const tail = dryRun ? "" : `，已回滚本次 ${undone.length} 处写入`;
    throw new Error(`${dryRun ? "预演" : "apply"} 失败${tail}：${e.message}`);
  } finally {
    setDryRun(false);
    lock?.release();
  }
  // 成功后才记 applied：writes 名单是 revert 的唯一依据（不再靠扫盘猜归属）
  if (!dryRun) {
    for (const r of results) {
      if (!r.ok) continue;
      persona.setApplied(r.channel, {
        injection: r.injectionPath || r.claudeMd || r.script || r.filePath || (r.files || []).join(",") || "",
        writes: (r.writes || []).map((w) => ({ path: w.path, created: !!w.created, backup: w.backup || null })),
      });
    }
  }
  return results;
}

export function revertChannels(arg, channels = CHANNELS, opts = {}) {
  const names = channelNames(arg, channels);
  const results = [];
  const lock = opts.lock === false ? null : acquireLock(lockPath(persona.homeDir()));
  try {
    for (const n of names) {
      const r = channels[n].revert();
      results.push(r);
      if (r.skip) continue;
      if (!r.ok) throw new Error(`${n}: ${r.error || "还原失败"}`);
    }
    clearLedger();
  } catch (e) {
    const undone = rollbackLedger();
    throw new Error(`revert 失败，已回滚本次 ${undone.length} 处写入：${e.message}`);
  } finally {
    lock?.release();
  }
  for (const r of results) if (r.ok) persona.clearApplied(r.channel);
  return results;
}

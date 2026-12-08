// 写配置时的互斥锁：两个 pojia 同时 apply，谁后写谁赢 —— 而"后写"的那份
// 是基于它读到的旧内容算出来的，会把前一个进程的写入覆盖掉。
// 更糟的是 revert：A 正在还原、B 正在注入，最后落盘的是谁完全看运气。
//
// 锁用 O_CREAT|O_EXCL（跨平台原子：POSIX 的 O_EXCL、Windows 的 CREATE_NEW），
// 锁文件里记 pid + 主机 + 时间。三条回收规则：
//   1. 读不出锁内容（写了一半就崩）→ 当作陈旧
//   2. pid 不存活 → 陈旧（进程被杀，锁没来得及删）
//   3. 超过 staleMs → 陈旧（pid 被系统复用给别的进程，防误判）
// 拿不到锁就等，等到 timeoutMs 抛人话。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** 同步睡眠：锁是同步语义（apply 是同步的），不能用 await。 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM = 进程在，只是没权限发信号
    return e && e.code === "EPERM";
  }
}

function readLock(file) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const info = JSON.parse(raw);
    return typeof info === "object" && info ? info : null;
  } catch {
    return null;
  }
}

function ageMs(file) {
  try {
    return Date.now() - fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export function lockPath(home) {
  return path.join(home, ".apply.lock");
}

/**
 * 拿锁。返回 { file, release() }；拿不到就抛错（不会返回 null）。
 * opts.lock === false 时调用方自己跳过，不走这里。
 */
export function acquireLock(file, opts = {}) {
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 30000;
  const staleMs = Number.isFinite(opts.staleMs) ? opts.staleMs : 120000;
  const started = Date.now();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  for (;;) {
    try {
      const fd = fs.openSync(file, "wx"); // 原子创建；已存在则 EEXIST
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }));
      fs.closeSync(fd);
      return {
        file,
        release() {
          try {
            fs.unlinkSync(file);
          } catch {
            // 已被别人回收 / 删掉，不算错
          }
        },
      };
    } catch (e) {
      if (!e || e.code !== "EEXIST") throw e;

      const info = readLock(file);
      const age = ageMs(file);
      const stale = !info || !pidAlive(info.pid) || age > staleMs;
      if (stale) {
        try {
          fs.unlinkSync(file);
        } catch {
          // 另一个进程也在回收，下一轮重试即可
        }
        continue;
      }

      if (Date.now() - started >= timeoutMs) {
        const who = info ? `pid ${info.pid}@${info.host || "?"}` : "未知进程";
        const secs = Math.round(age / 1000);
        throw new Error(
          `另一个 pojia 正在写配置（${who}，已 ${secs} 秒）。等它结束再试；确认没有在跑的话，删掉 ${file}`,
        );
      }
      sleepSync(100);
    }
  }
}

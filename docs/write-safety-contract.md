# 写入安全契约（dsh-pojia 与 pojia 共用）

两个项目都会改用户的配置文件：dsh-pojia 改 DSH profile 的 `package.json` / `cordis.patch.yml`，
pojia 改 codex 的 `config.toml`、claude 的 `CLAUDE.md`、各宿主的 `AGENTS.md`。

下面八条是**两边必须一致**的行为契约。改任何一条都要同时改两个仓库 ——
pojia 的 `npm run sync:check` 会逐字比对这份文件，漂移就报错。

> 本文件在两个仓库里**逐字一致**，不含任何项目特定路径。

---

## 1. 备份

- 后缀统一 `.pojia.bak`；首次写前备份，之后不覆盖（保留用户最初那份）。
- 兼容读旧的 `.pojia-bak`（少一个点），升级不丢用户备份。

## 2. 写入

- 临时文件 + 同卷原子替换（`File.Replace` / `rename`），不做原地写。
- 写后读回逐字比对，不一致即失败并还原备份。
- 目标不是普通文件（目录 / 设备）时提前报错，不尝试写。

## 3. 块外守恒

- 只改自己那对标记之间的内容，块外一个字节都不动（含用户文件末尾的空行）。
- 判定：摘掉标记块后，剩余文本的 `sha256` 必须与写入前一致；尾部换行不算差异
  （追加块时为对齐行首会补一个换行，那是块的一部分）。

## 4. 事务

- 一批写入（`apply all` / 一次安装）里任一环节失败，本次写过的全部退回。
- 原本不存在的文件在回滚时删除；已存在的写回原文。
- 「没装这个宿主」不算失败：标 skip 跳过，不触发整批回滚。

## 5. 还原

- 有备份、且用户装完之后没动过（块外指纹一致）→ 用备份逐字还原。
- 否则只摘块，保留用户后加的内容。
- 删除注入文件 / 启动器同样走台账，能回滚回来。
- 还原只按 apply 时登记的路径名单，不扫全盘猜归属。

## 6. 编码

- Windows 脚本（`.ps1`）必须 UTF-8 with BOM（PowerShell 5.1 靠它认中文）。
- `.bat` 必须纯 ASCII（`chcp 65001` 下中文 `echo` 会被 cmd 拆开）。
- `.sh` / `.command` 无 BOM，首行 shebang。

## 7. 可预演

- 写盘层提供 dry-run 开关：走完全同一条路径，但只报告会写哪些文件、新建还是覆盖，
  不落盘、不记状态。

## 8. 并发

- 一次写入批次（apply / revert / 安装）必须持文件锁；锁用 `O_CREAT|O_EXCL` 原子创建
  （POSIX 的 `O_EXCL`、Windows 的 `CREATE_NEW`）。
- 锁内容记 pid + 主机 + 时间。三条回收规则：读不出内容（写一半崩了）、
  pid 不存活、超过 `staleMs`（防 pid 被系统复用）。
- 拿不到锁就等；超时给一句人话（谁在写、已多少秒、怎么手动清）。
- 预演（dry-run）不写盘，不拿锁 —— 别人在写时也应该能看计划。

---

## 验收口径

| 平台 | 命令 |
|---|---|
| dsh-pojia（Windows） | `node scripts/gate.mjs`（含 `test/install-ps1-smoke.ps1` 46 项） |
| dsh-pojia（macOS/Linux） | `bash test/install-sh-smoke.sh`（52 项） |
| pojia | `npm test`（49 项，含写入台账 / 块外守恒 / 事务 / 护照 / dry-run / 并发锁 / 编码契约） |
| 两仓库一致性 | `npm run sync:check`（内核正文 + 本文件逐字比对） |
| 真实宿主验收（本地） | `npm run e2e:live`（拿本机真实配置当样本，断言 apply→revert 逐字还原） |

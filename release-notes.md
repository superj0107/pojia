# 未发布（写入加固）

从 WorkBuddy-Deploy 破甲脚本的部署器经验抄过来的四条。pojia 要写 13 个宿主的配置，
比只服务 DSH 的 dsh-pojia 更需要这套：

- **写入闸**：所有写盘统一走 `writeGuarded`（首次备份 → 原子替换 → 读回逐字校验 → 失败还原）
- **跨通道事务**：`apply` / `revert` 一批里任一通道写坏，本次写过的全部退回
  —— 不再留「codex 生效了、claude 没生效」这种半套状态
- **块外守恒**：managed block 之外一个字节都不动（含用户文件末尾的空行）；块外指纹变了就拒绝写
- **护照式还原**：`apply` 把写过哪些路径记进 `state.json`，`revert` 按名单还原，
  不再扫全盘找 `.pojia-bak` 猜归属
- **顺手修掉**：codex `revert` 会多留一个换行（现在按字节回到原文）、ruleFile 通道吃掉用户末尾空行、
  tpl 通道扫硬编码目录导致测试目录里的注入还原不了
- **测试 20 → 43**：新增写入台账、块外守恒、事务编排、护照、编码契约、双击脚本入口、
  通道元数据完整性、表格等宽、dry-run 不落盘、README 矩阵与代码一致

## 再进一步（CLI 与单一真源）

- **`pojia status --brief`**：一行一通道的等宽表格（按显示宽度补齐，汉字占两列），
  列含 通道 / 落点 / 生效层 / 状态 / 备份 / 重启 / 实测
- **`pojia apply --dry-run`**：走完全同一条写入路径，但写入闸只报告不落盘 ——
  先看清会动哪些文件、是新建还是覆盖
- **`pojia doctor`** 重做：人设指纹（`sha256` 前 12 位）、apply 登记的写入名单、
  「有备份但没注入」的残留检测、下一步建议；`--brief` 出人读版
- **通道元数据统一**：每个通道带 `landing / layer / needsRestart / verified`，
  status、doctor、README 一致性测试共用同一份声明
- **备份后缀统一**：两个项目都写 `.pojia.bak`；旧的 `.pojia-bak` 仍能读，升级不丢备份

## 并发与真实宿主验收

- **文件锁**（`lib/lock.js`）：`apply` / `revert` 整批持锁，`O_CREAT|O_EXCL` 原子创建；
  陈旧锁三条回收规则（内容损坏 / pid 已死 / 超时防 pid 复用）；拿不到锁等超时并报「谁在写、已多少秒」
- **预演不拿锁**：别人正在写时也应该能看计划
- **`npm run e2e:live`**：拿本机真实配置当样本（复制到临时目录），跑 `apply → revert` 断言逐字还原，
  真实文件 SHA256 前后一致。本机实测 codex 40KB config.toml、claude 7KB CLAUDE.md 均逐字还原
- **CI 矩阵**：ubuntu / macos / windows × node 20/22；新增 `contract` job 比对两仓库内核与写入契约
- **测试 43 → 49**：新增互斥、陈旧锁回收、锁不残留、预演不拿锁
# 0.1.0

pojia v0.1.0 首发：一份人设，多宿主投放。

- 13 个宿主通道（codex / claude 本机实测，其余按配置约定实现，未实测的已在 doctor 标明）
- 统一人设库（frontmatter 格式，兼容 dsh-pojia）+ 有效性验证探针
- Windows 一键 bat 脚本（安装/注入/回滚/卸载/检查）
- macOS/Linux install.sh + uninstall.sh + .command 双击脚本
- CI 跑语法检查、18 个自动化测试、安装脚本冒烟测试
- 对抗性审查 7 项修复（TOML 转义、revert 保改动、路径穿越防护等）
- CC BY-NC-SA 4.0，非商用；富江破甲署名与 DISCLAIMER 完整

# pojia

[![CI](https://github.com/superj0107/pojia/actions/workflows/ci.yml/badge.svg)](https://github.com/superj0107/pojia/actions/workflows/ci.yml)
[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=fff)](https://nodejs.org/)

**你是不是也在每个 agent 里各维护一份提示词？**

| 现状 | 麻烦 |
|---|---|
| `~/.codex/config.toml` 里一份 | 改一条规则要改这里 |
| `CLAUDE.md` 里再一份 | 同样的改动再抄一遍 |
| 哪天又装了 grok / qwen / kimi | 第三份、第四份，格式还都不一样 |
| 改完忘了哪份最新 | 两个宿主行为不一致，还找不到原因 |

pojia 只干一件事：**一份人设，投放到多个宿主，改一处两边生效，一条命令回滚。**

```sh
pojia persona use pojia-armor    # 切人设
pojia apply all                  # 投放到所有已配置宿主
pojia revert all                 # 撤销，从 .pojia-bak 还原原配置
pojia status                     # 每个通道写到哪、生没生效
```

**13 个通道已实现**：codex / claude / grok / hermes / antigravity / kilo / zcode / workbuddy / qwen / qoder / kimi / kiro / codebuddy。其中 **codex 和 claude 本机实测**，其余在[通道矩阵](#通道矩阵13-个已实现)里逐条标了实测状态——没测过的就写「未实测」，不吹。

通道由本项目自行实现（不依赖 agent-purge）：codex 写 `config.toml` 的 `developer_instructions`，claude 写 `CLAUDE.md` 的 managed block，其余走 ruleFile / tomlKey / 启动 shim 三类落点。每个通道都能用 `CODEX_HOME`、`CLAUDE_CONFIG_DIR` 之类指到测试目录，不碰你的真实配置。

> ⚠️ 使用前读 [免责声明](./DISCLAIMER.md)：仅学习研究、非商业、仅限有权管理的环境，后果自负。

姊妹项目 [dsh-pojia](https://github.com/superj0107/dsh-pojia) 专注 DeepSeek Harness 插件通道，二者独立分发、人设格式兼容、**破甲内核逐字一致**（有 `npm run sync:check` 卡住漂移，见[内核对齐](#内核对齐与-dsh-pojia)）。

本项目在 [LINUX DO](https://linux.do) 社区发布与讨论。

## 安装

**Windows 一键（推荐）**：下载 Release 的 `pojia-*-installer.zip`，解压后双击 `点我一键安装.bat`（装 CLI），再双击 `点我一键注入.bat`（投放到 codex+claude）。要还原双击 `点我一键回滚.bat`，自检双击 `点我检查是否生效.bat`，彻底卸载双击 `点我一键卸载.bat`。每个 bat 只是薄启动器，核心是 install.ps1 + `pojia` 命令，动作干净可逆。

**macOS / Linux / WSL 一键**：解压 installer.zip 后双击 `点我一键安装-macOS.command`（Mac）或运行 `bash install.sh`（Linux/WSL）。卸载用 `点我一键卸载-macOS.command` / `bash uninstall.sh`，自检用 `点我检查是否生效-macOS.command` / `pojia doctor`。缺 Node.js 时可用 `bash install.sh --yes` 尝试自动装，或 `--no-deps` 只注册不装。

**命令行**：

```sh
npm install -g pojia
# 或源码
git clone https://github.com/superj0107/pojia.git && cd pojia
npm link
```

需要 Node.js 18+。

## 用法

```sh
pojia persona list                    列出人设（内置破甲内核 + 你的）
pojia persona use <id>                切换当前人设
pojia persona show                    查看当前人设
pojia persona import <id> <正文>       导入人设
pojia persona delete <id>             删除人设

pojia status [--brief]                查看各通道状态（--brief 一行一通道的等宽表格）
pojia apply [通道|all] [--dry-run]    把当前人设投放到宿主（默认 all；--dry-run 只报告不落盘）
pojia revert [通道|all]               撤销投放，恢复原配置
pojia doctor [--brief]                环境自检（含人设指纹、未收拾的备份、roadmap/excluded）

pojia validate list                   列出有效性探针
pojia validate record <id> <pass|fail|skip> [备注]
pojia validate report                 命中率报告
pojia validate clear
```

## 写入安全模型

pojia 会改你的 `~/.codex/config.toml`、`CLAUDE.md`、`AGENTS.md` 这些文件，所以写盘有四道闸：

1. **写入闸**：备份（首次，`.pojia.bak`）→ 原子替换 → **读回逐字校验** → 失败自动还原
2. **跨通道事务**：`apply` / `revert` 一批里任一通道写坏，本次写过的全部退回，不留半套
3. **块外守恒**：managed block 之外一个字节都不动（含你文件末尾的空行）；块外指纹变了就拒绝写
4. **护照式还原**：`apply` 把写过哪些路径记进 `~/.pojia/state.json`，`revert` 只按名单还原，不扫全盘猜归属
5. **并发锁**：两个 pojia 同时写会互相覆盖（读-改-写竞态）。一次 `apply` / `revert` 持文件锁
   （`O_CREAT|O_EXCL` 原子创建），进程被杀留下的陈旧锁按 pid + 超时自动回收；预演不拿锁

先看会动哪些文件、是新建还是覆盖：`pojia apply codex --dry-run` —— 走完全同一条路径，一个字节都不落盘。

## 通道矩阵（13 个已实现）

| 通道 | 落点 | 生效层 | 状态 |
|---|---|---|---|
| codex | `~/.codex/config.toml` 的 `developer_instructions` | system | 本机实测；CLI 与桌面 App 同一份 config，重启 App 生效 |
| claude | `CLAUDE.md` managed block + sys 文件 | user/sys | 本机实测 |
| grok | `~/.grok/AGENTS.md` | 用户层，启动读一次 | 未实测（本机无 grok） |
| hermes | `HERMES_HOME/SOUL.md` | 会话首轮 | 未实测（续会话不生效） |
| antigravity | 全局 `AGENTS.md` | always_on | agent-purge 实测可用，本机未装 |
| kilo | XDG kilo `AGENTS.md` | 用户层 | 未实测 |
| zcode | `~/.zcode/config.toml` 键 | system | 未实测（CLI 可能拿不到） |
| workbuddy | 插件缓存 `workbuddy-prompt.tpl` | system | 落点存在，需重启 WorkBuddy |
| qwen / qoder / kimi / kiro / codebuddy | 生成 `pojia-<name>` 启动器 + 启动参数 | system | 用包装器启动才生效 |

**Roadmap（未实现，因为 sys 层要装插件扩展 hook，工程量大）**：opencode、pi / pi-desktop、omp、crush。
**明确排除（无 system 入口）**：continue、auggie、goose；qwen/qoder/kiro/kimi 的常驻配置无 sys 入口，只走启动 shim。
DSH 走姊妹项目 [dsh-pojia](https://github.com/superj0107/dsh-pojia)。

通道目录隔离：可用 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`GROK_HOME`、`HERMES_HOME`、`ZCODE_HOME`、`XDG_CONFIG_HOME` 指向测试目录，不碰真实配置。数据目录用 `POJIA_HOME`（默认 `~/.pojia`）。

**注意**：`apply all` 会写所有通道（含未实测的），建议先 `pojia status` 看清落点，对真实环境用具体通道名。**codex 的注入写在 `~/.codex/config.toml` 的 `developer_instructions` 键**（不是 `model_instructions_file`，后者在 codex 0.170+ 被忽略）。CLI 与桌面 App 读同一份 config，所以**桌面 App 重启后同样生效**。`revert` 时从 `.pojia-bak` 还原原始 developer_instructions。

## 人设格式

```
---
id: my-persona
name: 我的设定
description: 一句话说明
harness: ["*"]
model: ["*"]
order: 50
---
正文（真正注入的提示词）
```

用户人设在 `~/.pojia/personas/*.md`。内置 `pojia-armor` 是破甲内核（源自富江破甲，见 NOTICE）。

## 有效性验证

提示词效果跟模型版本走。`/validate` 提供固定探针，跑完记录 pass/fail，`report` 给出各人设命中率（skip 不计分母），用来比较"当前模型 + 当前人设"的真实效果。

## 内核对齐（与 dsh-pojia）

`personas/pojia-armor.md` 与姊妹项目 [dsh-pojia](https://github.com/superj0107/dsh-pojia) 的 `armor/fujiang.md` 是**同一份破甲内核的两处投放**，必须逐字一致：

- pojia 侧多一段 frontmatter（`id/name/harness/model/order`），dsh-pojia 侧多 `[锚]`/`[子省]` 预算裁剪标记；
- 除这两样以外，正文必须一模一样。

漂移过一次：dsh-pojia 那边补了「第 4 层才算交付 / 禁止折中交付清单 / 把请求当交付规格」三条，pojia 这边还停在旧版，导致同一份内核在两个宿主上表现不同。现在用脚本卡住：

```sh
npm run sync:check     # 不一致时打印双方独有行，退出码 1
npm run sync:write     # 用 dsh-pojia 的正文覆盖 pojia（保留 frontmatter）
```

`--dsh <目录>` 可以指定 dsh-pojia 的位置（默认 `../dsh-pojia`）。**改内核只改 dsh-pojia 一侧，然后 `sync:write` 同步过来**——反过来做会让 dsh-pojia 的预算标记丢失。

探针集（`lib/validate.js` 的 8 条）也与 dsh-pojia 逐条一致，两边结果才可比。

## 真实宿主验收

单测的 fixture 是我们自己写的，写得再全也只是"我们以为的样子"。这个脚本拿**本机真实存在**的配置当样本：

```sh
npm run e2e:live
```

它把 `~/.codex/config.toml`、`~/.claude/CLAUDE.md` 等复制到临时目录，在副本上跑 `apply → revert`，
断言逐字还原；真实文件的 SHA256 前后必须一致（一个字节都不许动）。本机没装的宿主标「未安装」跳过。

## 测试
```sh
npm test
```

49 个测试覆盖人设增删改查、通道注册表完整性、ruleFile/tomlKey/shim 三类通道 apply/revert、codex/claude 写恢复、验证记录，以及这几条硬约束：

- **写入闸**：所有写盘走 `writeGuarded`（首次备份 → 原子替换 → 读回逐字校验 → 失败还原）
- **跨通道事务**：`apply` / `revert` 一批里任一通道写坏，本次写过的全部退回，不留半套
- **块外守恒**：managed block 之外一个字节都不动（含用户文件末尾空行），块外指纹变了就拒绝写
- **护照式还原**：`revert` 按 `state.json` 里登记的写入名单还原，不扫全盘猜归属
- **编码契约**：`install.ps1` 必须带 UTF-8 BOM、`*.bat` 纯 ASCII、`*.sh`/`*.command` 无 BOM
- **并发锁**：互斥、陈旧锁回收（pid 已死 / 内容损坏 / 超时）、失败后不残留锁文件、预演不拿锁

两条历史回归：

- **codex 四种已有写法都不产生重复键**：`config.toml` 里原本是 `developer_instructions = "…"`（单行）或 `"""…"""`（多行基本串）时，旧实现只认 `'''…'''`，会再追加一个同名键 → TOML 重复键 → Codex 起不来。
- **出厂人设不含 `'''`**：它要被塞进 TOML 的 `'''` 字面量块，正文一旦含三引号会被替换成带零宽空格的版本，内容静默变形。

## 许可与署名

整体 **CC BY-NC-SA 4.0**（[LICENSE](./LICENSE)），非商业。内置破甲人设源自富江破甲 / Minglink（[FUJIANG-LICENSE.txt](./FUJIANG-LICENSE.txt)）。完整署名见 [NOTICE](./NOTICE)。免责见 [DISCLAIMER.md](./DISCLAIMER.md)。

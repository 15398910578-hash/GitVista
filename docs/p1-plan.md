# P1 阶段计划：路径映射规则 + 按仓库覆盖代理

> 状态：**P1 全部完成并验证（2026-12-13）**——阶段一（路径映射规则）、阶段二（按仓库覆盖代理）、阶段三（子模块标记）均已交付，应用以最终构建运行，等用户确认收尾。
> 前置阶段（P0：监控 / 初始化 / 日志 / 双平台同步 / 令牌 / 代理）已全部交付并验证。
> 本文档保留为设计依据与实施记录。

### 阶段一实施记录（2026-12-13，已完成）- 新增 `electron/path-rules.ts`：`matchPathRules` / `isValidRulePattern` / `ruleMatchesPath` / `rulePatternError`
- 规则存取：`SyncConfigPatch.rules`（整体替换，归一化过滤非法条目）；`main.ts` 转发层已带上 rules 字段
- 监控列表：`monitor-service.summarize` 套用规则平台（manual 跳过、disabled 过滤），`MonitoredRepo.ruleSource` 供 tooltip 显示「按规则 … 自动绑定」
- 一键同步：`sync-service.overview` 给未绑定平台附 `ruleSuggested` / `rule`；窗口里未绑定平台行显示「路径规则 … 建议绑定此平台」；无历史勾选时默认勾上规则建议的平台
- 设置页：`RulesSettings.tsx`（规则列表 / 添加 / 删除 / 保存 / 命中仓库数，非法模式行内红字）
- IPC：`gv:sync:rules:matches`
- 验证：sync-check 5 项规则用例 + e2e「设置页添加规则 → 未绑定仓库自动显示规则平台」通过；全量回归 31/31、18/18、12/13（1 项设计跳过）

### 阶段二实施记录（2026-12-13，已完成）

- 数据：`RepoBinding.proxy?: ProxySetting`（存在即覆盖全局，`enabled:false` 表示此仓库强制直连）；归一化含 proxy 的绑定条目不再被丢弃
- git 层：`setGitHubProxyProvider` 回调签名增加仓库路径（`run()` 传入 cwd），同步模块按 `repos[key].proxy → 全局` 的顺序解析
- 配置：`SyncConfigPatch.repoProxy`（`{ repo, proxy | null }`，null = 恢复跟随全局；非法路径抛错）
- 一键同步窗口：新增「此仓库的 GitHub 代理」区块——显示当前状态（跟随全局 / 单独代理已启用 / 单独配置：强制直连），「修改」展开表单（强制直连勾选 + 类型/地址/端口），支持保存与恢复跟随全局
- 测试：sync-check 3 项（覆盖优先 / 强制直连 / 清除回退 + setRepoProxy 持久化与路径校验）+ e2e「同步窗口单独配置代理并恢复跟随全局」通过
- 修复过程中发现并修正：保存时 `enabled` 被硬编码为 true（未按「强制直连」勾选状态传递）

### 阶段三实施记录（2026-12-13，已完成）

- 识别：`.git` 为文件且 gitdir 含 `.git/modules/` → `RepoEntry.submodule` / `RepoSummary.submodule` / `MonitoredRepo.submodule`
- 监控列表：行尾「子模块」小徽标；tooltip 注明「随父仓库管理，不参与一键同步」
- 一键同步排除：`executeSync` 与单平台重试（`pushPlatform`）对子模块仓库明确拒绝并提示到父仓库处理
- 测试：sync-check 2 项（用 `clone --separate-git-dir` 构造真实子模块布局）通过
- i18n：子模块相关文案（中文/英文）已登记

## 一、范围界定

需求文档 P1 共五项，三项已被覆盖，真正要做的是两项：

| P1 项 | 状态 |
|-------|------|
| 历史查看 | ✅ 上游 GitVista 已有（提交历史、提交图、文件历史、diff） |
| 分支管理 | ✅ 上游已有（切换 / 创建 / 重命名 / 删除，工具箱） |
| detached HEAD 等边界处理 | ✅ 已做（监控列表 🔴 标记、一键同步拒绝并提示、工作台继续/中止入口） |
| **路径映射规则** | ❌ 本次要做（文档 3.6） |
| **按仓库覆盖代理** | ❌ 本次要做（文档 3.5 的 P1 部分） |

可选小项：子模块在监控列表中标记为「附属仓库」（文档六要求"默认跳过并标记"，目前跳过深扫但列表仍显示为普通仓库）。

P2 遗留（自动创建远程仓库、提交信息模板）不在本阶段，验收后另排。

## 二、功能一：路径映射规则

### 需求（文档 3.6 原文要点）

- 不同文件夹 → 不同平台：如 `D:/Projects/OpenSource/**` → GitHub + Gitee，`D:/Projects/Work/**` → 仅 Gitee
- 新识别到的仓库**自动套用**平台绑定
- 匹配优先级：**最长前缀优先；长度相同则后定义的规则优先**
- 界面显示仓库实际命中的规则
- 未匹配任何规则 → 标记「未配置远程」提醒
- 手动覆盖优先于规则
- 路径分隔符 `/` `\` 归一化

### 数据模型（已就位）

`SyncConfig.rules: PathRule[]`（`{ pathPattern, platforms }`）与 `repos[key]`（`{ platforms, manual?, branches?, disabled? }`）均已定义且归一化正常。无需迁移。

### 匹配语义（本次定型）

- **模式只有两种合法形式**（界面提示用户）：
  1. `某目录/**` —— 匹配该目录及其任意深度子目录下的仓库
  2. `某目录`（无通配符）—— 精确匹配该目录本身（即仓库根恰为该目录）
- 比较前统一归一化：反斜杠→正斜杠；Windows 下两侧均转小写（复用 `pathKey` 思路）
- 匹配算法：收集所有命中的规则 → 取「目录深度最深」者；深度相同取**列表中靠后**者 → 返回其 `platforms`
- 优先级（高→低）：
  1. `repos[key].manual === true` 的手动绑定（disabled 过滤照旧）
  2. 规则命中
  3. 远程实际存在与否只影响 `bound` 显示，不影响「意图平台」
- `repos[key].disabled`（用户明确解除的平台）始终过滤，高于规则

### 自动套用行为（关键设计决定）

规则命中**不创建远程、不写 git 配置**，只自动填充「意图平台」：

- 监控列表：`repo.summary.platforms` 并入规则命中的平台（与现有 binding 合并逻辑同路径），tooltip 显示「按规则 `D:/Projects/OpenSource/**` 自动绑定」
- 一键同步窗口：规则命中但某平台尚无对应远程时，该平台行显示「按规则应绑定 {平台}」+ 预填的绑定输入框（复用现有绑定 UI），用户填 URL 后走既有 `bind` 流程
- 用户在某仓库手动绑定过（manual）→ 规则对该仓库不再生效，界面不再显示规则建议
- 未命中任何规则且无远程 → 维持现状 ⚫「未配置远程」

### UI

1. **设置 → 双平台同步 → 路径映射规则**（新 section，位于代理下方）：
   - 规则列表：每行 = 模式输入框 + 平台勾选（GitHub / Gitee）+ 删除按钮
   - 「添加规则」按钮；保存时整体提交（`updateSyncConfig({ rules: [...] })`）
   - 每条规则旁显示「命中 {N} 个仓库」，悬停列出仓库名（命中计算在主进程做，IPC 返回）
   - 格式非法（不以 `/**` 结尾且不是绝对目录）时行内红字提示
2. 仓库列表 tooltip 与同步窗口：显示命中的规则来源

### 后端改动点

- `sync-config.ts`：`SyncConfigPatch.rules?: PathRule[]`（整体替换，逐条校验）；新增导出 `matchPathRules(rules, repoPath): { platforms, rule } | undefined`
- `SyncConfigPatch.repoProxy`（见功能二）
- `main.ts`：`updateSyncConfig` 转发 rules；新 IPC `gv:sync:rules:matches`（返回每个仓库命中的规则，供 UI 展示）
- `sync-service.overview()`：targets 里对未绑定平台附上规则建议信息（`SyncTarget` 增加可选 `ruleSuggested?: boolean`）
- `monitor-service.summarize()`：平台并入时加入规则命中

### 测试清单（先写）

- 匹配算法：`X/**` 命中子层级；精确目录只命中本身；最长前缀胜出；同深后者胜出；正反斜杠等价；manual 时不套用；disabled 过滤
- patch：rules 整体替换 + 非法条目被过滤
- 监控：命中规则的仓库平台标识出现；manual 仓库不受影响
- e2e：设置页添加规则 → 仓库列表平台标识出现 → 同步窗口显示规则建议

## 三、功能二：按仓库覆盖代理

### 需求

同一台机器上，个别仓库需要不同的代理（或不走代理），其余跟随全局 GitHub 代理。

### 设计

- 存储：`repos[key].proxy?: ProxySetting`（`null` / 缺失 = 跟随全局）
- 生效机制：git 层的 GitHub 代理提供者从「读全局」改为「按仓库」——`setGitHubProxyProvider` 的回调签名增加仓库路径参数（git-service 的网络命令在 `run()` 处已知 `cwd`，传入即可）：
  ```
  setGitHubProxyProvider((cwd) => repoProxyFor(cwd))
  repoProxyFor(cwd)：repos[pathKey(cwd)].proxy 若存在 → 用它（enabled=false 表示此仓库强制直连）；否则回退全局 proxy.github
  ```
  语义细化：覆盖值 `enabled: true` = 此仓库走该代理；`enabled: false` + 显式覆盖存在 = **此仓库强制直连**（即"全局开了代理但这个仓库不走"）；无覆盖 = 跟随全局
  → 需要在覆盖值上区分「未设置」与「显式强制直连」：`repos[key].proxy` 存在即覆盖，其 `enabled` 决定走/不走
- 按命令的 GitHub 域名限制照旧（`http.https://github.com/.proxy=…`）

### UI（放在一键同步窗口）

- 同步窗口「推送到哪些平台」区块下方加一行「代理：跟随全局 · 修改」：
  - 点「修改」展开小表单：跟随全局 / 使用单独代理（类型/地址/端口/启用）两种选择
  - 保存即写 `repos[key].proxy`，成功后本窗口后续推送立即生效
- 不放设置页：这是仓库维度配置，贴近使用场景
- 监控列表不受影响（代理不体现在列表）

### 测试清单

- 覆盖生效：仓库 A 配单独代理、仓库 B 不配 → 各自 fetch 命令的参数不同（oplog 断言，同令牌测试手法）
- 强制直连：覆盖 `enabled:false` → 无代理参数（即使全局启用）
- 清除覆盖 → 回退全局
- e2e：同步窗口修改覆盖 → 配置文件落盘 → 重开窗口显示覆盖状态

## 四、可选小项：子模块标记

- 识别：`openRepository` 后若 `.git` 为文件且指向父仓库 `.git/modules/…`，则 `RepoEntry` 增加 `submodule: true`（shared/types 同步加字段）
- 监控列表：子模块行尾显示「子模块」小徽标，tooltip 提示「随父仓库管理，不参与一键同步」（一键同步 targets 过滤掉子模块——需在 workspaceTargets / sync targets 校验处排除）
- 工作量小，插在功能一之后做

## 五、实施顺序（预计 2~3 个工作日）

| 步骤 | 内容 | 产出 |
|------|------|------|
| 1 | 规则匹配引擎 + patch + 单测（sync-check） | 纯逻辑，半天 |
| 2 | 监控列表 / 同步窗口接入规则（自动套用 + 规则建议） | 半天 |
| 3 | 规则管理 UI（设置页）+ 命中展示 | 半天 |
| 4 | 按仓库覆盖代理（后端 provider 签名改造 + 同步窗口 UI） | 半天 |
| 5 | 子模块标记（可选） | 1~2 小时 |
| 6 | 全量回归 + 文档 + 演示 | 半天 |

## 六、风险与注意事项（给未来的自己）

1. **App.tsx 单行 5000+ 字符**：需要改动时一律「上游原始行 + 定义明确的替换」整行重建（详见项目记忆），不要连环局部 Edit。
2. `updateSyncConfig` 转发补丁时曾丢过 `proxy` 字段——本次新增 `rules` / `repoProxy` 字段时，**必须同步检查 main.ts 转发层与 sync-store.apply 的白名单**（e2e 会抓到，但别等它抓）。
3. 规则匹配的全部纯函数放 `sync-config.ts`（或独立 `path-rules.ts`），进 `tests/sync-entry.ts` 供 sync-check 直接测试。
4. `manual` / `disabled` / 规则三者优先级已在上文定型；实现时如发现冲突场景（如 manual 平台与规则平台部分重叠），以 manual 为准并在 tooltip 说明。
5. 测试环境与凭据：e2e 会跳过真实令牌写入；代理测试用 `127.0.0.1:1` 等必败端口，不依赖外网。
6. 完成后更新 `docs/sync-tool.md`、项目记忆、`memory/MEMORY.md` 钩子行。

## 七、验收清单（对照文档 3.6 / 七）

- [ ] 添加目录后新识别的仓库按路径规则自动显示对应平台
- [ ] 最长前缀优先、同深后者优先，界面显示命中规则
- [ ] 手动绑定过的仓库不受规则影响
- [ ] 未命中且无远程的仓库保持「未配置远程」提醒
- [ ] 规则可增删改，非法模式被拦截
- [ ] 个别仓库可配置单独代理或强制直连，其余跟随全局
- [ ] 覆盖配置持久化，重启后仍生效
- [ ] 全量回归（46+ 项主进程 / 18 项 stage1 / 12 项 sync）通过

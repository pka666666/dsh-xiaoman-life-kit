# R13-P09-CONTEXT 局部 patch 提案（未合入产品代码）

本目录只有**提案**，没有修改 `overlay/`、上游依赖或任何产品文件。

- `r13-p09-local-proposal.patch`：针对固定基线 PR #54 `04912042fe1a2b79d5c2881859bbeaef72d54058` 中三个文件的局部 diff，共 3 个文件、约 11 KB。
  - `overlay/dsh-onebot-qq/lib/group-topic.js`：新增候选口径 A 的 `assignTopicRounds()` 与 `maxRounds`（默认 20）轮窗口；保留 `maxAgeMinutes` / `gapMinutes` / `maxChars` / `capacity` 安全边界；`maxRounds: 0` 可回退旧 `maxMessages` 行为。
  - `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`：群回合记录前剥离 `[群聊话题回溯]` 块与群前缀（`cleanGroupUserText`）；`groupContext/getPromptContext` 增加可选 `excludeBlock`，过滤 QQ 回溯块中已包含的同群 journal 行（`excludeBlock` 为空时保留 Life 兜底）。
  - `overlay/dsh-onebot-qq/lib/bridge.js`：`_lifePromptContext` 读取**当前群**内存回溯块并作为 `excludeBlock` 传给 Life；不跨群、不新增模型调用。
- 候选口径 A **尚未经主控裁定**，不是锁定的产品定义；`GROUP_TOPIC_DEFAULTS.maxRounds` 的默认启用需主控批准。`bridge.js` 的 `groupTopicOptions()` 尚未接 `groupTopicMaxRounds` 配置项（最小改动未扩配置面）。
- 验证记录：`git apply --check` 在 PR #54 副本通过；三个文件 `node --check` 通过；在 `wt-54-patched` 隔离副本上运行 `fixtures/r13-p09-proposal-check.mjs` 4 项 PASS（见 `evidence/proposal-check-output.txt`）。未在真实宿主/QQ/模型上验证，未改生产库。
- 应用方式（由主控/整合负责人在授权分支决定；本任务不执行）：`git apply --check docs/research/R13-P09-CONTEXT/patches/r13-p09-local-proposal.patch`，确认后 `git apply ...`。
- 已知限制：只验证默认 `promptStyle=tag`；`plain` 抬头格式需在合入前补测；历史已污染 SQLite 行不会被本 patch 修复（只保证新写入干净）。

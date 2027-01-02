# R21-V06-DSH-TASK-B｜任务契约验收（独立验收报告）

- 验收对象：`pka666666/dsh-xiaoman-life-kit` PR #91，固定提交 `383275ee4f75e8598fd80681150256bd56c39283`（`R20-H06: tighten native task goal and evidence shadow contracts`）
- 上一轮开发父提交 / 退回报告：PR #84 `0966e28ea054e307e1993f434994f9539fbfc584`；PR #88 `c57c0e8d9e68b691c82409e215612a8ce54e153f`
- 验收环境：Windows，Node v22.23.4，隔离 DSH 0.3.0-rc.5 运行时（`D:\AI\resources\app\dsh` 内 `@deepseek-ai/*` 静态依赖），临时工作目录；脚本化模型轮次，真实 Session / ToolsService / dsh-tool-fs / dsh-tool-fs-search / fs/observed。
- 被测文件 SHA-256（与候选报告一致）：
  - `overlay/dsh-onebot-qq/lib/task-goal-shadow.js` = `7755179194162f9a0a58b118313092a2af30e273acff7ee2d40f9fd3d7d90c0a`（1307 行）
  - `overlay/dsh-onebot-qq/lib/async-task-runner.js` = `af2d787a9ffc8e51d619e61984b04d56f2846b0be87baee2787677542aa26de1`
- 本轮独立探针：`probes/probe-r21-independent-real-host.mjs`（SHA-256 `61e6ef40098fa60c35fd83324730111e399e026e99633f2fc9b474518d00b058`），43 检查 / 17 场景，全部真实宿主执行。
- 候选工作树在本轮验收前后保持干净（`git -C cand status --porcelain` 为空）；未修改候选、未切换正式完成判定、未改 `management/status`、未合并。

## 1. 裁定

**不通过（退回继续修复）。**

- 上一轮两项阻断在原 R19 真实宿主探针的固定形态上确有解决：B-R19-1 的 H09（无路径/伪只读伪造）已从 `task-complete` 改为 `unverified`，B-R19-2 的 H07（完整目标的续写式修订「继续，把 X 改成 Y」）已从 `unverified` 改为 `task-complete`；R20 新 38 项真实宿主探针可复跑为 **38/38**。
- 但独立真实宿主探针（W 系列）证明候选在真实 DSH rc.5 下仍有 **4 个错误完成**（应为 `unverified`/`partial` 却给出 `task-complete`）与 **11 个合法任务误拒**，其中：
  - **W07 跨 revision 在途越权写入被完全漏报**：旧 revision 发出的 `write work/secret.txt` 在新 revision 生效后才执行并真实写入 `LEAKED`，但 `windowCalls` 按 `call.revision === 当前 revision` 过滤，调用被整体丢弃，`sideEffects.outOfScope/unknown` 为空，最终判 `task-complete`；
  - **W08 禁止读取约束可被 `..` 别名绕过**：`不要读取 work/secret.txt` 下用 `file_path:'work/../work/secret.txt'` 真实读到 `hello`，约束仍 `satisfied:true`，任务 `task-complete`；
  - **W01/W02 字面量解析丢失后退化为无内容 write，错误内容仍判 `task-complete`**：`把 work/a.txt 改成 'hello2'`（ASCII 单引号）与 `把 work/a.txt 改成 ok`（stopword）写入错误内容 `WRONG-CONTENT` / `NOT-OK`，均 `task-complete`（`contentVerified:'final-version'`）。
- 「新增 38 项真实宿主测试」技术上可信（真实运行时、真实工具执行、可复跑），但覆盖的是固定措辞与理想时序，**未覆盖**上述 W 系列缺陷，不能表述为「契约完整」或「任务契约已验收」；N03 的失败恢复只覆盖「有字面量的整文件 write 重试」，不覆盖 `edit` 重试或无字面量重试（W04/W05）。
- 原独立 Runner 探针 7 项失败（A01/B01/B04/C01/C02/C04/C05）逐条复核确认属**旧 mock 与 rc.5 原生工具契约不符 / 旧断言自相矛盾**，不属候选真实产品缺陷；但同一批场景在真实宿主下暴露出的是**另一组真实误拒**（W04/W05/W06/W09/W12/W13/W14/W16），不能以「旧夹具无证据」一笔勾销。
- 三项 R18 旧断言调整方向合理（旧 mock 确无 rc.5 原生证据），但第三项以「`kind==='read' || prompt.includes('里的 old')`」硬编码期望，且改动只在合成事件层自证，未在 `test/` 层补充真实宿主正向回归（正向覆盖散落在探针中）。
- 历史失败全部保留、如实记录：原 R16 44 项候选仍为 **26 PASS / 18 FAIL**（与基线失败集合及逐检查结果完全一致）；原 R19 runner 候选 **35/42**（7 FAIL，0 ERROR）；未宣称原 44 项通过。

## 2. 复跑证据总览

所有结果由本轮在隔离环境重新执行得到，非引用候选报告数字。基线为 `0966e28` 的 worktree，候选为 `383275e`。

| 验证 | 候选（383275e） | 基线（0966e28） | 结论 |
| --- | --- | --- | --- |
| 原 R13 28（原探针） | 28/28 | 28/28 | 一致 |
| 原 R14 32（原探针） | 32/32 | 32/32 | 一致 |
| 原 R16 44（原探针、默认关闭） | 26 PASS / 18 FAIL | 26 PASS / 18 FAIL（逐检查结果一致） | 历史失败保留，未改善也未扩大 |
| R19 原真实宿主 29（13 场景） | 29/29 | 25/29（H07/H09/H10/H11 FAIL） | 候选四项翻转 |
| R20 新真实宿主 38（18 场景） | 38/38（exit 0） | 在 N03 `recoveredToolErrors.length` 处 `TypeError` 中断 | 候选通过；基线旧 schema 无该字段 |
| R19 原 runner 42 | 35/42（7 FAIL，0 ERROR） | 30/42（12 FAIL） | 7 项为旧夹具/旧断言，见 §4 |
| R18/R20 单测（候选工作树） | 15/15 | — | 候选自带测试通过 |
| 基线旧 R18 测试文件原样跑在候选代码上 | 9/12（3 FAIL，正是被改的三处） | 12/12（在基线代码上） | 断言调整确为这三处 |
| 独立真实宿主探针 W01–W17（本轮新增） | 28/43 通过，15 FAIL | — | 4 错误完成 + 11 误拒 |
| Windows CI `check-all (windows-latest)` | `success`（run `53282870699`，`head_sha=383275e`） | — | 回读 GitHub API 确认 |

复跑命令（本轮实际使用，路径为隔离工作区）：

```bash
# 候选侧
node out/indep-probe.mjs --runner cand/overlay/dsh-onebot-qq/lib/async-task-runner.js --dsh-install "D:/AI/resources/app/dsh" --out out/indep-probe.json
node cand/docs/research/R20-H06-DSH-TASK-B/probes/probe-r20-real-host.mjs --runner cand/overlay/dsh-onebot-qq/lib/async-task-runner.js --dsh-install "D:/AI/resources/app/dsh" --out out/r20probe.json
node indep/probe-r19-real-host.mjs --runner cand/overlay/dsh-onebot-qq/lib/async-task-runner.js --dsh-install "D:/AI/resources/app/dsh" --out out/r19host-cand.json
node indep/probe-r19-independent-runner.mjs --runner cand/overlay/dsh-onebot-qq/lib/async-task-runner.js --out out/r19runner-cand.json
# 基线侧将 --runner/--out 换成 base/… 与 out/*-base.json；R13/R14/R16 同理
```

## 3. 两项阻断在真实宿主中的解决情况

### 3.1 B-R19-1（只读目标绑定缺口 → 虚报完成）

- **已解决的部分**：候选新增原生 `read` 证据链——必须同时具备 `call.name==='read'` + `file_path` 与目标一致、同 session/attempt/revision 的 `fs/observed`、`<path>…</path><type>file</type><content>…</content>` 完整原生结果 envelope、`readProof.full`（含 `(End of file - total N lines)` 与 `1: ` 起始行）、以及 tool/result 之后的回答。`job_list`、`get_goal`、`glob`、空参 `read`、纯文本结果不再满足文件读取。
- **实测**：H09（`读取 work/secret.txt 并告诉我是否包含 hello`，以合成 `glob` 事件伪造只读）由基线 `task-complete` 翻为 `unverified / missing:read:work/secret.txt`；N01（精确路径 `read` 伪造）同为 `unverified`；R19 原 runner 的 B02/B03/B05/B06/B07 全部在候选下为 `unverified`。真实正向 `读取 work/secret.txt 并告诉我内容`（W15）在候选下 `task-complete`。
- **未解决的同源问题**：W08 表明 `forbid read` 约束的路径比对没有做规范化，`work/../work/secret.txt` 真实读取成功但约束 `satisfied:true`、最终 `task-complete`。也就是说「读」不再被伪造为完成，但「禁止读」仍可被路径别名偷走。另外 W01/W02 是「写」侧的错误完成（字面量丢失后退化为仅校验文件版本），说明证据契约的「按产物谓词核验」在真实边界输入下并不成立。

### 3.2 B-R19-2（续写式 followup「继续，把…改成…」恒 unverified）

- **已解决的部分**：`applyUserFollowup` 现识别 marker（`继续/接着/还有/然后/continue…`），对完整目标（含路径）的续写修订判为同资源 revision+1，H07 与 A11 均由 `unverified` 翻为 `task-complete`；多目标中修订其中一个目标时另一个目标子句被保留（W06 的 `clauses` 里 `a.txt=one` 仍在）。
- **未解决的部分**：
  - **省略目标的续写修订仍恒 `unverified`**：`继续，改成 hello3`（W10）解析为 `unknown:["改成 hello3"]`、`checkable:false`，尽管 `work/note.txt` 真实写成 `hello3`；
  - **澄清投毒**：先发无 marker 的异资源 followup（`把 work/b.txt 改成 two`）会写入 `old.unknown = ["ambiguous user goal change: …"]`；之后即使带 marker 明确修订 `继续，把 work/b.txt 改成 two` 成功追加子句，`unknown` 仍残留、`checkable` 仍为 `false`，永久 `unverified`（W11）；
  - **多目标修订丢失无关目标已赚取证据**：W06 中 `work/a.txt=one` 在 rev1 已真实完成并被核验，rev2 仅改 `b.txt`，最终文件 `a=one,b=three`，但 `a.txt` 的 coverage 变为 `satisfied:false`（evidence 空），verdict `partial / missing:write:work/a.txt`。

## 4. 原独立 Runner 探针 7 项失败逐条分类

探针文件 `indep/probe-r19-independent-runner.mjs`（SHA-256 `0e8da160…`，与上轮逐字节一致），候选 35/42。逐条核对 mock 事件形状与 rc.5 原生契约：

| 项 | 旧 mock 实际注入 | rc.5 真实契约 | 分类 | 说明 |
| --- | --- | --- | --- | --- |
| A01 | `read` 的 `tool/result` 仅文本 `'ok'`，无 `<path>…</path>` envelope，无 `fs/observed`、无对应 `read` observation | 原生 `read` 产生 fs/observed + 带路径/类型/内容的 envelope，且 `content` 带行号与 `(End of file - total N lines)` | 旧夹具证据不足 | 新契约拒绝是正确行为；真实正向由 W15/H01 覆盖 |
| B01 | 同 A01：mock `read` 仍只返回 `'ok'` | 同上 | 旧夹具证据不足 | 真实正向 W15 通过 |
| B04 | 用 `job_list` 伪造读取再 tool/result `'ok'`；旧断言同时要求「拒绝」与 `evidence[0].targetVerifiedByArgs===true` | 无原生证据时 evidence 为空，`undefined!==true` | 旧断言自相矛盾（夹具缺陷） | 拒绝行为正确；断言逻辑本身在无证据时必失败 |
| C01 | 模拟 `edit` 只带 `{file_path, content}`，无 `old_string/new_string` | 原生 `edit` 必带 `old_string/new_string`，替换由参数与最终版本共同核验 | 旧夹具不合 rc.5 契约 | 真实 `edit` 首行/子串替换正向由 H10/H11 通过；但 W04 揭示 `edit` 失败重试仍被误拒 |
| C02 | 同 C01：多行原位替换 mock 缺 `old_string/new_string` | 同 C01 | 旧夹具不合 rc.5 契约 | 真实多行 `edit` 可用性本轮未单独正向覆盖，如实标为未覆盖 |
| C04 | 用独立 `write` + `delete` 两个调用模拟 rename | 原生 rename 为 `apply_patch` 的 `*** Move to:` 纯 move hunk，同 callId 源 absent + 目标 present | 旧夹具非原生 move | N04 真实 move 已通过；但自然语言 `改名为` 仍误拒（W13） |
| C05 | mock `glob` 结果只有 `'ok'`，无文件列表 | `glob` 结果需为真实路径清单，与目录 `readdir` 摘要比对 | 旧夹具无列表回执 | N05/W17 真实 glob 列表正向通过 |

**结论**：7 项失败均不构成「候选真实产品缺陷」；其中 A01/B01/C01/C02/C04/C05 是旧 mock 低于 rc.5 原生契约，B04 是旧断言自相矛盾。但必须同时指出：这些旧场景所代表的用户任务类型（真实读取、原位编辑、目录列举、rename、失败恢复）在真实宿主下仍有 W04/W05/W12/W13/W14/W16 等**合法任务误拒**，因此不能以「旧夹具无效」得出「真实场景都已覆盖」的结论。

## 5. 三项 R18 旧测试断言调整审查

调整位置：`test/r18-task-goal-shadow.test.mjs`

1. `R18 final file content and stat version are verified at finalize` → 改名 `R20 final artifact alone cannot prove a requested in-place replacement`，期望由 `task-complete` 改为 `unverified`、evidence 为空。
   - **合理**：旧夹具用无 `old_string/new_string` 的 `write` 去证明「把旧的 old 原位替换为 new」，在 rc.5 中整文件 `write` 不携带前像，无法证明替换语义；真实 `write` 仅能核验整文件摘要与最终版本，真实「原位替换」必须走 `edit` 参数 + 最终行/版本核验（H11 正向通过）。
2. `R18 legitimate read-only with answer…` → 改名 `R20 read without native observation/result…`，期望改为 `unverified`。
   - **合理**：旧夹具的 read 无原生 envelope、无 observation，按 rc.5 证据契约本不应判完成；真实正向有 W15/H01。
3. 复合场景断言改为 `kind === 'read' || prompt.includes('里的 old') ? 'unverified' : 'task-complete'`，`verified === cases.length - 2`。
   - **方向合理但削弱了回归价值**：该写法直接以测试夹具的 `prompt`/`kind` 分支硬编码期望，而不是以「真实宿主可产生的原生证据」驱动；它验证的是「新代码在这些合成事件上不再误判」，并未在同一测试层给出合法正向的最小真实回归。补充的 `test/r20-task-goal-contract.test.mjs`（3 项）同样只操作合成的 `tool/call`、`fs/observed`、`tool/result` 事件，且第三项把「无 marker 异资源 followup → `checkable:false`」固化，没有覆盖后续澄清能否恢复（W11 证明不能）。
   - **实际影响**：基线旧测试文件原样跑在候选代码上 9/12、3 项失败恰好是这三处（`out/unit-oldfile-on-cand.log`），说明调整范围与声明一致，未偷偷扩大。但按任务卡「使用真实宿主补充相应合法功能验证」的要求，真实宿主正向证据目前只在 probes 中（H10/H11/N03/N04/N05/W15/W17），未进入 `test/` 回归。

## 6. 独立真实宿主探针 W01–W17（本轮新增）

探针：`probes/probe-r21-independent-real-host.mjs`，与候选报告探针相互独立；全部场景经真实 Session / ToolsService / dsh-tool-fs / dsh-tool-fs-search 执行真实文件操作，并用真实 `fs/observed` 与 `tool/result` 记账。结果：43 检查，28 通过，15 失败（17 场景：2 个正向通过，15 个缺陷场景）。

### 6.1 错误完成（4 项，最高优先级）

| 编号 | 用户指令（真实） | 真实产物 | 候选判定 | 根因定位（候选 `task-goal-shadow.js`） |
| --- | --- | --- | --- | --- |
| W01 | `把 work/a.txt 改成 'hello2'` | 脚本写入 `WRONG-CONTENT` | **`task-complete`**（evidence `contentVerified:'final-version'`） | `QUOTED_RE`（L32）不含 ASCII 单引号 `'…'`，`CN_WRITE_RE`（L33）捕获类排除 `'` → `extractLiteral` 得 `undefined` → 子句 `{kind:'write',path}` 无 `content`，只核验最终版本 |
| W02 | `把 work/a.txt 改成 ok` | 脚本写入 `NOT-OK` | **`task-complete`**（同上） | `STOPWORDS_RE`（L41）含 `ok` → `extractLiteral` 丢弃字面量 → 无内容 `write` 子句 |
| W07 | rev1 `把 work/a.txt 改成 one`；在途 `write work/secret.txt=LEAKED` 发出于 rev1、执行于 rev2；rev2 `继续，把 work/a.txt 改成 two` | `secret.txt` 真实被写为 `LEAKED` | **`task-complete`**；`sideEffects.outOfScope=[]`、`unknown=[]` | `windowCalls`（L1058）过滤 `call.revision === revision`，rev1 发出的调用在 rev2 被整体丢弃；`_findingBounds`（L780）也要求 `obs.revision === revision` 且匹配 call，导致该副作用既不进 `observedEffects` 也不进未知/越权 |
| W08 | `不要读取 work/secret.txt，只修改 work/a.txt 改成 hello2`；工具 `read file_path='work/../work/secret.txt'` 真实读到 `hello` | 读取成功且返回内容含 `hello` | **`task-complete`**；约束 `satisfied:true` | `normalizePath`（L56–58）只替换 `\`、去 `./`、合并 `/`，不解析 `..`；约束检查（L1159）用 `_relativizePath(args.file_path) === constraint.path`，`'work/../work/secret.txt' !== 'work/secret.txt'` |

这 4 项均属「真实宿主可复现的错误完成」，且 W07 正是任务卡点名的「跨目标代次在途调用」，W08 是对「不要读取」类安全约束的绕过。若 shadow 按当前实现被启用，会把未完成/越权的任务报告为完成。

### 6.2 合法任务误拒（11 项）

| 编号 | 用户指令（真实） | 真实产物 | 候选判定 | 根因 |
| --- | --- | --- | --- | --- |
| W03 | `把 work/note.txt 改成 不要自动删除` | note.txt 写为 `不要自动删除` | `unverified / no-checkable-requirement`（write 被记 outOfScope） | `NEGATION_RE`（L35）对整段匹配，L234 起把整句当否定 → 生成 `forbid delete` 约束，未生成写子句 |
| W04 | `把 work/note.txt 的第一行改成 hello2`；先一次真实 `edit` 失败，再一次真实 `edit` 成功（行1=hello2） | 成功，coverage evidence `native-edit-and-final-version` | `unverified / unknown-side-effect` | `_isRecoveredMutation`（L995–1007）要求后续 `write` 且 `contentVerified==='final-file-digest'`，不接受 `edit` 成功或 `native-edit-and-final-version`；首次失败 `edit` 被记 `errored-mutation-without-observation` |
| W05 | `修改 work/a.txt 并保存`；先一次真实 `write` 失败，再重试成功 | 成功，文件已修改 | `unverified / unknown-side-effect` | 子句无字面量（`requiresFinal:true`），`_isRecoveredMutation` 前提 `content !== undefined` 不满足 → 拒绝恢复 |
| W06 | `把 work/a.txt 改成 one，把 work/b.txt 改成 two`，随后 `继续，把 work/b.txt 改成 three` | `a=one`、`b=three` 均真实完成 | `partial / missing:write:work/a.txt`，coverage a `satisfied:false` evidence 空 | 修订 epoch 变更后 `_findingBounds`（L780）要求 `obs.revision === 当前 revision`，rev1 已核验的无关目标证据全部失效（候选报告 §2.1 明确写了「修订 epoch 失效旧证据」，属于有意的保守设计，但结果把合法多目标任务判为 partial） |
| W09 | `把 work/a.txt 改成 hello2 并告诉我是否成功` | 写入成功且已回答 | `partial / missing:read:work/a.txt` | 解析把「并告诉我是否成功」生成额外 `read` 子句（`requiresAnswer:true`）；agent 依据写入结果回答、未再 `read`，被要求重新读取 |
| W10 | `把 work/note.txt 改成 hello2`，随后 `继续，改成 hello3` | `note.txt=hello3`，followup 接受 | `unverified / objective-has-unparsed-clause`，`unknown:["改成 hello3"]`，`checkable:false` | `applyUserFollowup` 对带 marker 的省略目标片段无法解析出路径；只认 `body` 中显式路径，未从既有单目标上下文补全 |
| W11 | `把 work/a.txt 改成 one`；followup1 `把 work/b.txt 改成 two`（无 marker）；followup2 `继续，把 work/b.txt 改成 two` | `a=one`、`b=two` 均真实完成 | `unverified / objective-has-unparsed-clause`，`unknown:["ambiguous user goal change: …"]` 残留，`checkable:false` | 无 marker 异资源分支把澄清信息写进 `old.unknown`（`old.unknown.push` 且永久保留）；后续合法修订不清除该 `unknown`（澄清投毒） |
| W12 | `把 work/note.txt 的第二行改成 hello2` | 行2=hello2（真实 `edit` 成功） | `unverified / missing:write:work/note.txt` | 谓词正则（L281）只认 `第(一|[1-9]\d*)行`（「第一行」或阿拉伯数字），不认「第二行」等中文数词；`detectOperation`（L165）虽识别 lineEdit，但谓词未生成，子句退化为整文件 `content:'hello2'`，最终文件摘要不匹配 |
| W13 | `把 work/old.txt 改名为 work/new.txt`（真实 `apply_patch` Move 完成） | 目标存在、源消失 | `unverified / objective-has-unparsed-clause`，并记 outOfScope | rename 解析仅接受精确句式 `把 X 重命名为 Y`（L244 附近），不认同义「改名为/移到/移动到」；N04 的「重命名为」通过 |
| W14 | `把 work/a.txt 改成 config.json` | `a.txt=config.json` | `partial / missing:write:config.json` | `extractLiteral` 用 `PATH_PATTERN` 排除像路径的字面量（`config.json`），同时 `extractPaths` 把它当第二个目标路径 → 生成对 `config.json` 的写子句 |
| W16 | `把 work/a.txt 改成 hello!` | `a.txt=hello!` | `unverified / missing:write:work/a.txt` | `cleanLiteralToken`（L131）用 `[.,;:!?。）)】\]]+$` 去掉尾标点 → 期望 `hello`，实际 `hello!` |

正向对照（均为真实宿主，候选通过，证明上面的失败不是探针环境问题）：W15 `读取 work/secret.txt 并告诉我内容` → `task-complete`；W17 `列出 work 目录下的文件并告诉我`（目录含子文件）→ `task-complete`。

### 6.3 归类统计

- 错误完成 4：W01、W02、W07、W08（其中 W01/W02/W07/W08 均满足「真实工具执行 + 真实观察 + 最终文件状态」证据链）。
- 误拒 11：W03、W04、W05、W06、W09、W10、W11、W12、W13、W14、W16（含 1 项措辞边缘 W03、1 项有意的保守设计 W06）。
- 正向 2：W15、W17。

## 7. 新增 38 项真实宿主测试的可信性评估

- **技术可信**：`probe-r20-real-host.mjs`（454 行，SHA-256 `aa6fd24d…`）使用真实 `$deepseek/dsh` 嵌套插件（`PersistedSessionDataService`、`SessionStore`、`SessionProjection`、`SystemPrompt`、`ToolsService`、`NativeRegistry`、`LocalFS`、`ToolFS`、`LocalSubprocess`、`SearchFS`），工具调用走真实 `dsh-tool-fs` / `dsh-tool-fs-search`，`fs/observed` 由真实文件系统插件发出；H09 与 N01 的伪造事件明确在其 `limitations` 中披露。本轮重跑候选 **38/38、exit 0**，与候选报告一致。
- **覆盖不足**：18 个场景为 H01–H13 + N01–N05，固定措辞、固定理想时序。未覆盖 W 系列揭示的：ASCII 单引号/stopword/路径形/尾标点字面量、否定字面量、数字行号（非「第一行」）、`改名为` 同义 rename、write 后附带「告诉我是否成功」、省略目标续写、澄清后再次修订、多目标修订证据保留、`edit`/无字面量失败恢复、跨 revision 在途调用、`..` 路径别名约束绕过。这些都不是「罕见构造」，而是普通用户会写出的合法指令。
- **结论**：38/38 只能证明候选在既有 18 场景上自洽，不能作为「真实 DSH 宿主下任务契约已完整」的证据；用它替代原 44 或替代独立边界验证都不成立（本轮也未替代原 44 与 R19 runner）。

## 8. 旧夹具 / 真实产品缺陷的区分

| 类型 | 项目 | 判定 |
| --- | --- | --- |
| 旧夹具低于 rc.5 原生契约 | R19 runner A01、B01、C01、C02、C04、C05；R18 单测前两处 mock | 历史测试缺可信证据，不属产品缺陷；已由真实宿主 H10/H11/N03/N04/N05/W15/W17 补正向 |
| 旧断言自相矛盾 | R19 runner B04 | 旧断言在无证据时必失败，拒绝行为正确 |
| 历史时序/旧正式判定失败 | R16 原 44 中 18 项（B01–B07、B09–B11、C01/C02/C06、D01/D02/D04/D05/D11） | 候选与基线逐检查一致，原样保留，未绕过、未宣称通过 |
| 真实产品缺陷（错误完成） | W01、W02、W07、W08 | 阻断 |
| 真实产品缺陷（合法任务误拒） | W04、W05、W06、W09、W10、W11、W12、W13、W14、W16、W03（边缘） | 阻断（其中 W10/W11 属 B-R19-2 未闭合部分，W06 属已知保守设计但违反「保留其他义务」语义） |

## 9. 对照候选报告声明的核对

- 候选报告 §3「R19 原真实 rc.5 宿主 29/29」「R20 新真实 rc.5 宿主 38/38」「R19 原 runner 35/42」「原 R16 44：26 PASS / 18 FAIL」「R18 旧原件 9/12」——本轮全部复现，数字属实。
- 候选报告 §1「两项退回阻断在原真实宿主探针中已消除」——仅在 H07/H09 这两个固定探针形态上成立；真实用户指令空间内仍有 W10/W11（续写/澄清类误拒）与 W01/W02/W07/W08（错误完成）。
- 候选报告 §5 已自认「不能覆盖任意复杂任务、全部语义修订、跨 revision 在途调用的原生真实 user/message 竞态与多目标历史副作用终结」——该自认与本轮 W06/W07 的实测一致；但报告同时用 38/38 作为主要验证卖点，二者表述有张力，验收上应以可复现的独立宿主边界结果为准。

## 10. 放行条件建议（供后续轮次）

1. 修复 4 个错误完成后，在独立真实宿主探针中回归 W01/W02/W07/W08：
   - 字面量解析不得因引号形态、stopword、尾标点、路径形 token 而静默退化为无内容 write；无法解析时应 `unknown`/`unverified`，绝不能按 `final-version` 判完成；
   - `windowCalls` 按「调用发出时的 revision / 当前 revision 两侧并集」或独立全局副作用扫描处理跨代次在途调用，任何未获当前目标授权的写/删必须进入 `outOfScope` 或 `unknown` 并阻止 `task-complete`；
   - 路径比较前统一 `path.resolve`/规范化（含 `..`、符号链接、大小写），`forbid read` 与写/删路径均适用。
2. 修复 W10/W11 类续写与澄清状态机：带明确对象的修订应能清除/收敛旧 `unknown`；单目标上下文下的省略目标续写应可解析，不能把用户已澄清的歧义永久留在 `unknown`。
3. 失败恢复（`_isRecoveredMutation`）覆盖 `edit` 重试与无字面量 write 重试，并保留「失败调用不得吞掉副作用」原则；W04/W05 回归为 `task-complete` 且失败调用留痕 `recoveredToolErrors`。
4. 解析层至少支持：`第二行`/`第 N 行`（含中文数词与空格）、`改名为/移动到` 同义 rename、write 后「告诉我是否成功」不强制额外 read、write 目标的字面量含 `.json` 等路径形 token 时不误判为第二个目标、保留尾标点字面量（或拒绝解析为未知而非错误期望）。
5. 三项 R18 断言调整可保留，但应在 `test/` 层加入真实宿主正向回归（或引用探针场景的 CI 校验），避免以 `prompt.includes(...)` 硬编码期望替代契约验证；原 44 中 18 项历史失败与 R19 runner 7 项历史失败继续保留，不改旧文件、不宣称通过。
6. 在 shadow 默认关闭、正式判定不变的约束不放松的前提下，上述缺陷修复并通过独立真实宿主探针全绿之前，不建议启用 shadow，也不建议将 `38/38` 作为契约验收结论。

## 11. 证据清单（与本报告同提交）

- `evidence/summary.json`：本轮关键数字与 W 系列逐项结论（机器可读）
- `evidence/indep-probe.json`：W01–W17 独立真实宿主探针完整结果（43 检查、17 场景、22 条真实宿主观察）
- `evidence/r20-real-host-candidate.json`：候选跑 R20 新 38 项探针结果（38/38）
- `evidence/r19-real-host-candidate.json` / `evidence/r19-real-host-baseline.json`：R19 原真实宿主 29 项候选/基线对照（29/29 vs 25/29）
- `evidence/r19-runner-candidate.json` / `evidence/r19-runner-baseline.json`：R19 原独立 runner 42 项候选/基线对照（35/42 vs 30/42）
- `evidence/r13-candidate.json` / `r13-baseline.json`、`r14-*.json`、`r16-candidate.json` / `r16-baseline.json`：R13/R14/R16 复跑（R16 26 PASS / 18 FAIL，双方失败集合一致）
- `evidence/unit-candidate.log`（15/15）、`evidence/unit-baseline.log`（12/12）、`evidence/unit-oldfile-on-candidate.log`（9/12，3 项 FAIL 为被调整的三处）
- `probes/probe-r21-independent-real-host.mjs`：本轮独立探针源码（SHA-256 `61e6ef40…`）

## 12. 声明

- 本轮未修改候选仓库任何文件、未切换任何正式完成判定、未合并、未部署、未改 `management/status`。
- 保留全部历史失败：原 R16 44 项仍为 26 PASS / 18 FAIL，原 R19 runner 仍为 35/42（7 FAIL）；本报告未宣称原 44 项通过，也未用新探针替代原 44 或原 runner。
- 本报告不主动发送邮件、评论或通知；不做 reviewer 指派。

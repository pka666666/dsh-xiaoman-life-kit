# R4-VH05-R5-R2 独立验收固定 SHA 清单

验收日期：2026-12-31。以下哈希均为本次独立验收时在本地对象/文件上重新计算。

## 1. 固定验收对象（git）

| 对象 | commit | tree |
|---|---|---|
| R4-H05-R5-R2 候选 | `a8f86219a4c9a31839b541a5dac46c6b242206c7` | `779db5c064cdff0a926854669cbb4ce6fe73879d` |
| 上一轮 R5 候选（父提交） | `c5dca84568abdb9769c97b014649ad11c6b4574e` | `6380d789ada29266c35a863dd957e45537e73c35` |
| PR #48 基线 | `026778db0df216d6fd82ca0ab00188a61c7b2703` | `bd5c470c2af17ae7fe0c8071c0df6a84a1040d20` |
| 上一轮独立退回报告提交 | `f418410950b73e8dc3126515e82b922bd3b5c842` | `ed44766fed42cc590d361315820ee594a0f51f79` |
| PR #45 真实票据接口 | `f1362d746851f9726c258e7598504b3d868f2cfb` | `acce6fa1a81f2419b5d85b6ea820934e23ffd4c1` |

- 候选远端分支：`codex/r4-h05-r5-r2-acoustic-selection-20261231` = `a8f86219a4c9a31839b541a5dac46c6b242206c7`
- 候选父提交关系：`a8f8621` 的父提交即 `c5dca84`；`git rev-list --count 026778db..a8f8621` = 2。
- 规范基线：`origin/main` = `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`；`origin/management/status` = `7588abaa843364a94373e08f769a3441455fa831`（`PROJECT_PROGRESS.md` 第 17/240/261 行）。
- 改动范围（`git diff --name-status c5dca84 a8f8621`）：24 文件（M 7 / A 17），+23205 −2760；`scripts/h05-r3`、`overlay`、`patches`、`shared`、`docs/current/design` 均零改动（`git diff --quiet 026778db a8f8621 -- <path>` 退出 0）。

## 2. 候选关键文件（原始文件 SHA-256）

| 文件 | SHA-256 |
|---|---|
| `scripts/h05-r5/evaluate-blind.mjs` | `c44b579a2c6cf0b477fab08ac1ff159fdaed109e40670f149998f42c255cc839` |
| `scripts/h05-r5/run-compare.mjs` | `842135255d5848127407020309a75f2e7548d10efacab318eedb6e2f57d7e9e2` |
| `scripts/h05-r5/ticket-binding.mjs` | `1b1c08392cd4ca47492d93e964564cb864a2850e32bf1ec1652fb1d0bc3b9884` |
| `scripts/h05-r5/build-aggregate.mjs` | `0307984d58147c9f86b1dc3988b412b0a04c98f4eebb7aa17b516e7a069292d8` |
| `scripts/h05-r5/verify-rotation.mjs` | `e9a890c4b64a67c6b83a1b84d7671e947761383d4efc5db0895715e7ef484113` |
| `scripts/h05-r5/independent-recompute.py`（开发方脚本，未作为验收依据） | `1fa9b128e6ba3ff02f9283561fbb2cc7f97e7218a128b7510dd6198f4c146f78` |
| `scripts/h05-r5/model-descriptors.mjs` | `d298b7d5f0e56c6c5edd0e646d7ab60a230d1206d3f2e8610af27513a238d367` |
| `test/h05-r5-isolated-adapters.test.mjs` | `a781d644a70f35564396345cb9e716dc3486463b1c1694c25f793d009ccd6e17` |
| `docs/testing/R4_H05_R5_MATURE_ACOUSTIC_SELECTION_20261231.md` | `733994395ec5919f03a1ff78f082a614e4f27044f9f1b8c2c5da0fc9396994ae` |
| `docs/testing/evidence/r4-h05-r5-r2-recompute-20261231/synthetic-control-aggregate.json` | `801d5ec107adde8470c181d1c88d106f020712767550f3a85cb858f168c8a40b` |
| `docs/testing/evidence/r4-h05-r5-acoustic-compare-20261231/synthetic-control-aggregate.json`（同步更新） | `801d5ec107adde8470c181d1c88d106f020712767550f3a85cb858f168c8a40b` |
| `docs/testing/evidence/r4-h05-r5-r2-recompute-20261231/independent-recompute.json` | `979d35dff5b8e4e83540890f1ca7cc0b899276fdff6107181a1fb4d94c37bc4c` |

旧 R5 聚合 JSON（`c5dca84`）为 `a0f43b8a9cdaf1a36170622d81a5a7020d365b8a74b5d64fe9182d6ccd2c7068`，用于对照，不随本轮提交。

## 3. PR #45 固定版 fixture

| 文件 | SHA-256 | 与 `f1362d74:overlay/dsh-dafeiyu-life/lib/<file>` 比对 |
|---|---|---|
| `test/fixtures/h05-r5/pr45-f1362d74/PIN.json` | `2f4a1a68398ab2194cd827c2349046a7be86e3215815306970be81d9331d90d8` | PIN 声明 sourceCommit=`f1362d74…` |
| `.../life-passive-observation-source.mjs` | `829bd502b78b4ef39e20bcaa091759076745c2c37d5c1d72bab3dcdd41810af8` | 一致 |
| `.../life-agreement-kernel.mjs` | `d0d011beec767160205f2b63789f01f24dfed508be9538aab87e1e5c801d5dd8` | 一致 |
| `.../life-private-policy.mjs` | `0d22bcaef8bc7e08e21e0cb1d577beb263bb833885483f81b09a7d9e3780a111` | 一致 |

## 4. 模型资产与标签（本地文件重新计算，与候选 PIN 一致）

| 资产 | 大小(B) | SHA-256 |
|---|---:|---|
| `zipformer-small-int8/model.int8.onnx` | 27038066 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` |
| `ced-tiny-int8/model.int8.onnx` | 6133417 | `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` |
| `ced-mini-int8/model.int8.onnx` | 10451715 | `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946` |
| `ced-small-int8/model.int8.onnx` | 22626947 | `ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489` |
| 4 候选共用 `class_labels_indices.csv` | 14675 | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` |

## 5. 盲测清单与真值（本地，未上传内容）

| 文件 | SHA-256 |
|---|---|
| `blind-synthetic-control.json`（126 行，四键白名单） | `ded8bbbbcf973708cc3a04dc23efb626ae65bfe841c07f41df5a47d35672a903` |
| `truth-synthetic-control.LOCAL-ONLY.json`（126 行，LOCAL-ONLY） | `bea730c50b1b4b5054a6b75918c0a9b020967de9507e1fd96fcdc833ad453d15` |

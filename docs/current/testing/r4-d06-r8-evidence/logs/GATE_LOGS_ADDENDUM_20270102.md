# R4-D06-R8 门禁日志补交说明（2027-01-02）

背景：独立验收报告 PR #82 指出，收尾报告
`docs/current/testing/R4_D06_R8_EXPORT_REJECT_CLOSEOUT_REPORT_20270102.md`
§0/§4 引用的 8 项门禁日志在候选提交 587198cd 中未提交且不在 SHA256SUMS。
本分支（基于候选 587198cd，不含任何产品代码改动）补交原始日志：

| 报告引用文件名 | 来源（原开发会话工作区 logs/，2027-01-02 13:48–14:03 生成） | 核验结果 |
|---|---|---|
| check-all-candidate-402of402.txt | check-all-cand.txt | # tests 402 / # pass 402 / 全部门禁通过 |
| patch-apply-candidate.txt | patch-apply-cand.txt | pass 1 / fail 0（发行补丁逐字节一致） |
| runtime-overlay-candidate.txt | runtime-overlay-cand.txt | total 91 / same 91 / missing 0 / different 0 / errors 0 |
| identity-memory-runtime-candidate.txt | identity-runtime-cand.txt | agreement-runtime 与 memory-runtime 集成 passed |
| session-rebind-candidate.txt | session-rebind-cand.txt | pass 1 / fail 0 |
| ast-audit-candidate.txt | ast-cand.txt | pass 1 / fail 0（XIAOMAN_AST_AUDIT=1 verify-patch-apply） |
| ast-extract-fixture-candidate.txt | ast-extract-cand.txt | Acorn 提取与 graph 集成 fixtures passed |
| environment.txt | 补录（原文件遗失） | Node v22.23.4、Git 2.55.0.windows.3、Windows build 26100（NTFS），与报告 §0 一致 |

前 7 项为原开发会话在候选 587198cd 上运行的真实原始日志，仅按报告引用名重命名，内容逐字节未改；
environment.txt 为补录记录，已如实标注。候选分支
codex/r4-d06-r8-export-reject-ambiguous-empty-20270102 的 HEAD 保持 587198cd 不变。

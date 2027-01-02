# 固定 SHA CI 与前置查询证据（只读 GitHub API）

查询时间：2027-01-02（UTC+8，本机验收期间）。查询对象均为 `pka666666/dsh-xiaoman-life-kit`，未修改任何远端状态。

## 1. 固定候选 `587198cd049c38e5b7ba503389d7804fee7277b6`

- 远端测试分支：`codex/r4-d06-r8-export-reject-ambiguous-empty-20270102`，HEAD 等于 `587198cd049c38e5b7ba503389d7804fee7277b6`（`git ls-remote` 核对）。
- `GET /repos/.../commits/587198cd.../check-runs`：`total_count = 0`，无任何 check-run（包括 `check-all (windows-latest)`）。
- `GET /repos/.../actions/runs?head_sha=587198cd...`：`total_count = 0`，无 workflow run。
- `GET /repos/.../pulls?state=all&head=pka666666:codex/r4-d06-r8-export-reject-ambiguous-empty-20270102`（测试分支）：返回 0 条，未找到 Draft 或正式 PR。
- 结论：任务前置“原开发者补交 Draft PR 和固定 HEAD Windows CI”未满足。

## 2. 开发基线 PR #77 `a30f6aaccb0f0a6f57e1d70225a876519ce96590`（仅作输入核对）

- 对应提交 check-runs：`check-all (windows-latest)` 为 `completed / success`，head SHA 匹配 `a30f6aac...`。
- 该 CI 属于基线候选 PR #77，不能替代固定候选 `587198cd...` 的 CI。

## 3. 状态入口

- `management/status` 分支在验收期间读取为 `50321c45cbd7342b6d2ca9d51e7f487ca621ff4f`；其 `PROJECT_PROGRESS.md` 中 R4-V06-R8 任务卡与固定候选说明一致，明确“无CI仅保留限定证据，不放行”。

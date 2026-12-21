<!--
PR 标题将作为 squash 合并后的提交标题，格式：`<type>[(scope)]: <summary>`
示例 / Example: `fix(studio): preserve draft state after reload` or `feat(studio): support batch upload`
合并方式固定为 Squash and merge，合并后自动删除分支。
请勿使用相对路径 Markdown 链接（在 `.github/` 下会失效），请用反引号书写仓库路径。
-->

## Summary

<!-- 一句话概括本 PR 解决的问题或新增的能力。 / Concise overview of what this PR changes. -->

Closes #

## Before & After

<!-- 改之前是什么样 vs 改之后是什么样（无行为变化可写"行为无变化 / No behavior change"）。 -->

- **Before**:
- **After**:

## Why & Scope

<!-- 说明根因、取舍与被否决的替代方案，并列出本 PR 实际触碰的文件或目录范围。 -->

改动范围 / Scope: `<paths>`

## Validation & Screenshots

<!-- 附上实际运行过的检查命令及结果摘要；涉及界面或板块样式改动请同时附桌面端与移动端截图。 -->

- Command(s):
- Screenshots (desktop + mobile for UI/block changes):

## Release Note

<!-- 面向用户的一句话说明；无需发版说明则保持 NONE。 -->

```release-note
NONE
```

## Checklist

- [ ] Changes stay strictly within the declared scope (no unrelated formatting or edits) / 改动严格限于声明范围，无无关顺手修改
- [ ] `pnpm check` passed locally / 本地已通过 `pnpm check`
- [ ] Official block/variant changes: ran `node scripts/refresh-block-digests.mjs --family all --check` (and updated thumbnails if visuals changed) / 若改动官方板块或变体，已通过摘要校验并在视觉变化时更新缩略图
- [ ] `packages/*` behavior/API changes: added a changeset (`pnpm changeset`) / 若改动 `packages/*` 行为或接口，已附 changeset
- [ ] `docs/specs/*` frozen spec changes: linked accepted ADR & `D-NNN` ID / 若改动冻结契约，已附 ADR 链接与 `D-NNN` 编号
- [ ] First-time contributor: I confirm my contribution is licensed under `AGPL-3.0` and I have read and agree to the lightweight CLA in `GOVERNANCE.md` §3 / 首次贡献者：我确认本次贡献采用 `AGPL-3.0` 授权，并已阅读且同意 `GOVERNANCE.md` §3 中的轻量 CLA

# dsh-html-studio v1.0.1 发布说明

> 仓库 `xiasharp2017/dsh-html-studio` 的首个补丁版本（tag `v1.0.1`，npm `dsh-html-studio@1.0.1`），基于 `1.0.0`。

## 一、本版修复：工具参数名写错不再静默生效

`1.0.0` 里 8 个 `dsh_html_*` 工具中，只有 `dsh_html_upsert_page` 用 `id` 表示页面 id，其余工具（`style`、`check_style`、`comments`、`audit` 等）都用 `page_id`。代理按多数工具习惯传 `page_id` 给 `upsert_page` 时，DSH 宿主不执行 JSON Schema 校验，该参数被静默忽略，页面被写到默认的 `index`，而返回文本里的 `id=index` 混在长文本中容易被漏看。

本版从三处兜底：

### 1. 参数别名（`src/tools.ts`）

- `dsh_html_upsert_page` 现在同时接受 `page_id` 与历史名 `id`，两者**完全等价**；推荐与其他工具统一用 `page_id`。
- 两者都传且不一致时**明确报错且不写入任何页面**，不再静默选其一。
- schema 同时声明两个参数，`additionalProperties: false` 下两者都合法。

### 2. 未知参数硬校验（`src/dsh/toolAdapter.ts`）

- 在 DSH 工具适配层按各工具 schema 的 `properties` 白名单校验入参：出现未知参数即**当场报错并列出合法参数名**，本次调用不执行。
- 覆盖全部 8 个工具，把「拼错参数名 → 静默回落到默认行为」变成「拼错即报错」。
- 例外场景：`id`/`page_id` 现为 `upsert_page` 的合法别名，不会被误判。

### 3. 返回文案强化（`src/tools.ts`）

- 写入/更新后首行始终显示目标 `id`，紧跟一行醒目的核对提示：
  - 未传页面 id：`注意：本次未指定页面 id，已写入默认页面 index。若要新建其他页面，必须显式传 id 或 page_id。`
  - 已传页面 id：`请核对：本次新建/更新的目标页面 id=…（新页面/已存在的页面）。`
- 技能文档 `skills/SKILL.md` 同步写明：**统一用 `page_id`**，写完必须核对返回里的 `id=`。

## 二、兼容性

- 行为变化：以前拼错参数名会静默忽略，现在会报错返回 `isError`。依赖「传错也照写 index」的调用方式需更正参数名。
- `id` 历史参数名继续可用；已有调用（含显式 `id`）行为不变。
- 功能、数据目录、端口、路由、工具数量与 `1.0.0` 完全一致；Node / DSH 版本要求不变（Node `>=24.22.1 <27`，DSH `>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0`，在 `0.3.0-rc.1` 上验证）。
- 许可证 Apache-2.0；第三方组件许可见 `THIRD-PARTY-NOTICES.md`。

## 三、验证结果

| 项 | 结果 |
|---|---|
| TypeScript 检查（host / web） | 通过 |
| 构建 `scripts/build.mjs` | 通过 |
| 新增 `test/tool-args.test.mjs` | 6 项通过：page_id 别名、id 历史名、两者冲突报错、默认 index 提示、未知参数拒绝、合法参数不误伤 |
| 全量测试 `node --test "test/**/*.test.mjs"` | 282 项：274 通过、0 失败、8 跳过（本机无符号链接权限） |
| 打包检查 `scripts/check-pack.mjs` | 通过 |
| 发布门禁 `validateReleaseFiles(root, 'v1.0.1')` | 通过 |

## 四、升级方式

- 联网：`dsh plugin --profile web add dsh-html-studio@1.0.1`（24 小时内钉版本）。
- 离线：用 `dsh-html-studio-1.0.1-offline.zip` 解压后按其中 `安装说明.txt` 操作。
- 升级后需**新建会话**（或重启 DSH）使新工具 schema 生效。

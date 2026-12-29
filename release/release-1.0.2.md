# dsh-html-studio v1.0.2 发布说明

> 仓库 `xiasharp2017/dsh-html-studio` 的首个功能版本（tag `v1.0.2`，npm `dsh-html-studio@1.0.2`），基于 `1.0.1`。

本版围绕「工作台可用性」与「画布对话面板对齐主对话框」两条线：左侧页面列表可调整宽度与重命名，画布对话面板补齐会话、模型、附件能力，并修复试用中暴露的会话切换与列表重复问题。

## 一、左侧页面列表：宽度可拖动、标题可改名

### 1. 宽度可调整（`web/src/constants.ts`、`PageListSidebar.tsx`、`App.tsx`、`styles.css`）

- 新增分隔条 `role="separator"`，支持 Pointer Capture 拖动、方向键微调、Home/双击复位；范围 180–420px，默认 232px。
- 宽度写入 `--sidebar-width` / `--sidebar-half` CSS 变量，工作台内所有固定偏移统一改用变量；拖动态加 `dsh-studio-resizing` 屏蔽 iframe 抢事件。
- 宽度持久化到 `localStorage`（键 `dsh-html-studio:sidebar-width`）。

### 2. 页面标题内联重命名

- 侧栏每行新增铅笔按钮，双击标题进入内联 `<input>`；Enter/blur 提交、Escape 取消。
- 新增 `POST /api/page-rename`（`src/server.ts`）与 `web/src/api.ts` 的 `postRenamePage`：鉴权、`assertSafeId`、去控制符、限长 120，复用 `src/project.ts` 既有 `renameNode` 写盘事务与 SSE 广播。
- 只改项目树里的显示标题，物理页面文件 `.dsh-html-studio/pages/<id>.html` 保持不变，不影响已有链接与导出。

## 二、画布对话面板对齐主对话框

### 1. 交互能力（`client/src/CanvasChat.tsx`、`chatBridge.ts`、`ui.tsx`、`locales.ts`、`types.ts`）

- 新增会话下拉、模型下拉、推理强度下拉、文件按钮、附件草稿栏。
- 支持粘贴图像/文件与拖放：`fileUpload.upload` / `uploadImage`、`fileDrag.read`、`beginSubmission` 与 prompt 内容块按宿主契约组装。
- 模型目录通过 `modelDirectories.directoryFor` 解析，随 `chatRevision` 变化重新解析。
- 中英文文案与回形针等图标补齐。

### 2. 切换会话后不再「一直准备中」

切换会话时只改本地 `activeSessionId` 不会让宿主建立 `scope` / `binding` 与模型目录。现通过 `retainChatSession` 主动调用 `ctx.get('sessions').retain(id, { source: 'dsh-html-studio', facets: { conversation: true } })`，切走时释放引用，并触发模型目录重解析。

### 3. 会话列表与主会话一致

原先直接渲染 `SessionListState.ids`，导致本机 72 个 mnemon-review 子代理会话共用 `Mnemon · idle review` 而出现大量重复。现由 `chatSessionOptions(state, archived, limit)` 复刻宿主 `dsh-client-ui-workspace/src/client/tree.ts` 的可见性规则：

- 排除 `origin === 'subagent' | 'side'`；`blank` 只保留当前会话；
- 排除 `WorkspaceSnapshot.archivedSessionIds` 中的归档会话；
- id 去重、同名短 id 消歧、上限 200；
- `mainViewSessionId` 沿 `parentId` 上溯定位主视图会话（`CanvasPanel` 同步改用）。

### 4. 接入宿主 Workspace Controller 服务

归档集合不在 `useSessions` 内，本版接入 main slot 标准 prop `useWorkspaces`（`SnapshotSelectorHook<WorkspaceSnapshot>`）读取 `archivedSessionIds`；降级路径订阅 `ctx.get('workspaces').list`（`WorkspaceController super(ctx, 'workspaces')`），覆盖归档推送的实时变化。

## 三、兼容性

- 纯功能增强，不改变 8 个 `dsh_html_*` 工具的参数、数据目录 `.dsh-html-studio/`、端口 `43217`、路由 `/dsh-html-studio/*`、工具前缀与技能名。
- 重命名只改显示标题，已有页面文件与导出结果不变；未升级的客户端不会调用新接口。
- Node / DSH 版本要求不变（Node `>=24.22.1 <27`，DSH `>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0`）。
- 许可证 Apache-2.0；第三方组件许可见 `THIRD-PARTY-NOTICES.md`。

## 四、验证结果

| 项 | 结果 |
|---|---|
| TypeScript 检查（host / web） | 通过 |
| 构建 `scripts/build.mjs` + `dist/` 入库一致性 | 通过 |
| `notices:check` / `check:bundle` / `check:pack` | 通过 |
| 新增 `test/page-rename.test.mjs`、`test/web-sidebar.e2e.test.mjs` | 通过 |
| 新增 `test/client.canvas-chat.upgrade.e2e.test.mjs`、`retain.e2e.test.mjs`、`session-filter.e2e.test.mjs` | 6 个 CanvasChat E2E 全通过（含归档集实时变更、降级路径） |
| 全量 `npm test` | 288 项：280 通过、0 失败、8 跳过（跳过的 8 项为当前环境不允许创建文件符号链接） |
| `verify:codegen` | 通过（正向编译 2 项、反向拒绝 4 项） |
| 发布门禁 `validateReleaseFiles(root, 'v1.0.2')` | 通过 |

## 五、升级方式

- 联网：`dsh plugin --profile web add dsh-html-studio@1.0.2`（24 小时内钉版本）。
- GitHub Release 附带的 `.tgz` 也可直接用 pnpm 以 URL 安装。
- 本地 `link:` 开发安装需 `npm run build` 后重启 DSH 生效。

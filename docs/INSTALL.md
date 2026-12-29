# 安装与故障排查（dsh-html-studio）

## 四种安装路径

| 方式 | 目标（填给 DSH） | 说明 |
|---|---|---|
| npm（推荐） | `dsh-html-studio` | 唯一包名，不会被旧名 `dsh-canvas` 的占位包劫持 |
| 仓库 URL | `https://github.com/xiasharp2017/dsh-html-studio` | pnpm 以 git 依赖安装，读取仓库里的 `package.json`、`cordis.patch.yml` 与已提交的 `dist/` |
| Release tarball | `https://github.com/xiasharp2017/dsh-html-studio/releases/download/v<版本>/dsh-html-studio-<版本>.tgz` | 每次发布由 `npm pack` 生成并附到 Release，离线/内网也可先下载再用本地路径 |
| 本地目录 | 仓库的绝对路径（如 `F:\Code\WorkspaceDSH\dsh-html-studio`） | 开发时使用；`plugin_manager` 会建立 link，改完代码重启 DSH 生效 |

DSH 侧操作：**Plugins** > **Add plugin** 填上述目标；或让代理调用
`plugin_manager` 的 `install_bundle`，`target` 为同一字符串。

## 不要安装旧的裸包名 `dsh-canvas`

npm 公共仓库里有一个**他人保留的占位包**：

```text
dsh-canvas@0.0.1   (author: dushaobindoudou, "name reserved; first release in development")
```

它只有 `package.json` 和 `README.md`，既没有 `dsh.bundle.patch`，也没有
`cordis.patch.yml`。安装旧名会从 npm 装到占位包，然后在校验阶段报：

```text
Cannot validate installed package dsh-canvas: Error: dsh: failed to read overlay
... node_modules\dsh-canvas\cordis.patch.yml: Error: ENOENT: no such file or directory
```

**请安装 `dsh-html-studio`，不要安装旧的裸包名。**

## 从旧版本迁移

- 本插件使用包名 / 插件 id `dsh-html-studio`（`v1.0.0` 为独立仓库 `xiasharp2017/dsh-html-studio` 的首个正式版本，`v1.0.1` 为其补丁版，`v1.0.2` 为功能版），与旧画布插件 `dsh-lan-canvas` 及更早的 `dsh-canvas` 互相独立，可并存。
- 如果 profile 里仍以 `dsh-canvas` 或旧路径引用本插件，最稳妥的方式是：
  1. 在 **Plugins** 页面移除旧条目；
  2. 重新安装 `dsh-html-studio`（npm / 仓库 URL / 本地目录）；
  3. 重启 DSH；
  4. 新建会话确认工具与技能已加载（见下节自检）。
- 工作区数据 `.dsh-html-studio/` 不受影响，重装后继续使用。

## 安装后自检

1. 新建会话，确认 **8 个 `dsh_html_*` 工具**与 **`dsh-html-studio` 技能**出现；
2. 左侧栏出现「HTML 工作台」，打开后左侧是页面列表（可收起/删除），右侧直接预览当前 HTML 页面（无画布平移缩放/节点连线）；左侧页面列表底部的风格入口可点选切换（收起侧栏后左上角展开把手旁保留紧凑风格按钮），底部导出栏可导出当前页 HTML / PNG；硬编码页面切换风格时自动生成可移除的主题映射覆盖块（支持页面自定义变量、渐变、半透明与 SVG 配色）并提示映射/跳过数量，切换前先显示只读预览框确认；侧栏底部显示「已映射 N 处 · 跳过 M」与「移除映射」，每页行带「映射 N」徽标与悬停「解除映射」，风格菜单可逐页移除/重新映射/应用映射并可「复制 AI 改写请求」，收起侧栏后紧凑按钮带「映射 N」徽标，刷新后状态保留（切回自由发挥或 `dsh_html_style action=unmap` 也可移除）；有映射时导出 HTML 可选含当前风格映射或原始硬编码；
3. 若显示授权错误，刷新工作台或重启 DSH。

命令行自检：

- `npm run typecheck`：Host 与 Web 两套 TypeScript 检查；
- `npm run build`：生成 `dist/index.mjs`、`dist/client.js`、`dist/web/*`、`dist/design/**`；
- `npm run check:bundle`：清单、patch、locale、icon、SKILL、8 工具 + 技能 + 4 路由握手；
- `npm run check:pack`：`npm pack` 实际产物必须包含
  `cordis.patch.yml`、`dist/index.mjs`、`dist/client.js`、`locale`、`icon.svg`、
  `docs/DETAIL.md`、`skills/SKILL.md`、`LICENSE`、`THIRD-PARTY-NOTICES.md`，
  且不得包含 `.map` 文件；
- 版本以仓库 `package.json` 的 `version` 为准；Release 标签为 `v<version>`。

## 运行时参数与数据位置

| 项 | 值 |
|---|---|
| 本地服务端口 | `43217`（占用时自动递增最多 20 次，最后随机端口） |
| 工作台 HTTP 服务 | 仅绑定 `127.0.0.1`，路径 `/w/<scope>/`，凭据通过 URL fragment 交付 |
| 数据目录 | `<工作区>/.dsh-html-studio/`（`project.json`、`pages/index.html` 等） |
| 页面 iframe 安全策略 | `sandbox="allow-scripts"` + 严格 CSP（外链资源不会加载，请内联） |
| 浏览器相关审计 / 截图 | 需本机 Chrome/Edge；可用 `DSH_CANVAS_BROWSER` 指定可执行文件 |
| 沙箱降级开关（仅已知受限环境） | `DSH_CANVAS_ALLOW_NO_SANDBOX=1`（默认保留 Chromium 沙箱） |

## 常见问题

- **左侧没有「HTML 工作台」**：确认已安装 `dsh-html-studio` 而非旧包名，且安装后重启过 DSH。
- **页面空白 / 外链样式丢失**：工作台 CSP 会拦截外链与相对路径资源，请使用 `inline_assets` 或把 CSS/JS/图片内联进 HTML。
- **点了页面里的链接没跳转**：工作台不支持页面内跨页跳转，会提示并高亮可交互元素；切换页面请用左侧页面列表。
- **旧项目里有多页**：工作台默认预览 `index`（没有时显示第一页），其余页面在左侧页面列表切换；历史页面文件保留在 `.dsh-html-studio/pages/` 中，可在列表里删除。

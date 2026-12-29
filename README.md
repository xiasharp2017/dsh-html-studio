# dsh-html-studio · DeepSeek Harness HTML 工作台

**包名：`dsh-html-studio`** ｜ 版本：`1.0.2`

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

把「HTML 页面 + 点选检查器 + 设计风格 + 审计」搬进 DeepSeek Harness 主面板的 bundle：代理用 8 个 `dsh_html_*` 工具写入自包含 HTML 页面，人在工作台里直接看页面、点选元素、写批注，用输入框「设计」入口（或 `/htmlstudio`）选设计系统后再让代理生成。

> 说明：本插件由画布插件 `dsh-lan-canvas` 改造而来，**已去掉画布层**（React Flow、节点/连线、平移缩放、顶栏、右键菜单、画布截图与多页 ZIP 导出，以及 `dsh_html_arrange` 工具），以新包名 `dsh-html-studio` 独立发布。`1.0.0` 为首个正式版本，`1.0.1` 为其补丁版；当前 `1.0.2` 新增：左侧页面列表宽度可拖动并持久化、页面标题内联重命名、画布对话面板对齐主对话框（可选会话/模型/推理强度、添加文件、粘贴图像/文件、拖放附件、过滤子代理与归档会话）。原有能力包含：单页预览 + 左侧页面列表、点选检查器与批注、设计风格切换与服务端主题映射覆盖层（切换前只读预览、按页移除/恢复映射、导出 HTML 可选是否含映射，映射覆盖页面自定义变量、渐变、半透明颜色与 SVG 配色）、一键复制 AI 改写请求、设计审计与代码生成、HTML/PNG 导出。数据目录 `.dsh-html-studio/`、端口 `43217`、路由 `/dsh-html-studio/*`、工具前缀 `dsh_html_*`、技能名 `dsh-html-studio` 都是独立标识，可与原「画布」插件并存且互不影响。

## 功能

- **单页预览 + 左侧页面列表**：左侧列出所有 HTML 页面（可手动收起，悬停可删除），点击切换右侧唯一的全屏预览（默认优先 `index`）；没有画布节点、连线、平移缩放或工作台顶栏；页面在 `sandbox="allow-scripts"` iframe 中运行。
- **侧栏可定制**：拖动分隔条调整页面列表宽度（键盘方向键微调、双击复位，宽度持久化）；双击标题或点铅笔按钮可内联重命名页面，改名经服务端事务写盘并广播，页面文件名不变。
- **画布对话面板**：可选会话、模型与推理强度，支持添加文件、粘贴图像/文件、拖放附件；会话列表与主会话一致，自动排除子代理/旁支、非当前空白会话与归档会话。
- **点选联动**：点击页面内元素由探针桥回传（xpath、标签、文本、计算样式），右侧浮出检查器，可复制修改请求、添加/解决/删除批注；SSE 让主会话改稿后页面实时刷新。
- **主会话与悬浮球**：面板左下角悬浮球显示代理运行态/待处理，点开在工作台上直接继续会话；输入框常驻「设计」chip 与 `/htmlstudio` 命令。
- **设计系统 / 风格**：内置风格、从 HTML/CSS/URL 反抽取、从 shadcn/AntD 主题导入、导出/导入品牌包；风格锁定时写入页面自动注入 token 与组件样式。左侧页面列表底部的风格入口显示当前风格（未指定时为「自由发挥」），点击可展开菜单直接切换或解除锁定；侧栏收起时左上角展开把手旁保留紧凑风格按钮；AI 的 `dsh_html_style` 设定入口保留。切换只替换注入的 token 块、不改写页面原 CSS；对硬编码页面，服务端主题映射层会在页面末尾生成可移除的 `<style id="dsh-theme-map">` 覆盖块，把颜色/字体/圆角/阴影/渐变/半透明（`color-mix`）及 SVG `fill`/`stroke` 映射到当前风格的 `--ts-*` 变量，页面自定义 CSS 变量（如 `--brand`）也会按其用途映射到语义变量；图片背景 `url()`、`@keyframes` 等无法映射的保留原样并计入跳过。切换风格前先弹出只读预览（页面变化、映射/跳过数量与覆盖 CSS 片段），确认后才写入。左侧页面列表底部显示「已映射 N 处 · 跳过 M」与「移除映射」，每页行带「映射 N」徽标与悬停「解除映射」；风格菜单内可按页移除、全局移除/重新映射，并可「复制 AI 改写请求」把未 token 化页面交给 AI 改写；侧栏收起后左上角紧凑按钮带「映射 N」徽标；`dsh_html_style action=unmap`（可传 `page_id` 只移除该页）或切回自由发挥也可一键回退。
- **审计与代码生成**：设计契约、可访问性、视觉回归、设计漂移、多尺寸截图评审；`dsh_html_style action=codegen` 导出 React / CSS / Tailwind / shadcn / AntD / iOS / Android / 小程序代码。
- **导出当前页**：工作台底部导出栏提供「导出 HTML」（不注入探针；当前页有主题映射时可选「含当前风格映射」或「不含映射（原始硬编码）」）与「导出 PNG」（当前页完整截图，包含当前风格映射效果）。
- **8 个 Host 工具**：`open / upsert_page / get_state / style / check_style / design_system / audit / comments`。

## 环境要求

- DeepSeek Harness（Desktop 或 Web），需要 Host 工具与 Web 客户端能力。
- Node.js `>=24.22.1 <27`（见 `package.json` 的 `engines`）。
- 审计截图 / 视觉回归需要本机 Chrome/Edge；可用 `DSH_CANVAS_BROWSER` 指定浏览器路径。

## 安装

命令行一键安装：

```bash
dsh plugin --profile web add dsh-html-studio
```

发布后 24 小时内建议钉住版本：`dsh plugin --profile web add dsh-html-studio@1.0.2`。

图形界面：在 DSH 的 **Plugins** > **Add plugin** 中填包名 `dsh-html-studio`、仓库 URL，或选择本仓库绝对目录（本地开发目录为 link，改完代码构建后重启 DSH 生效）。

本地开发 profile 也可以用 `link:` 依赖 + `node_modules/@local/dsh-html-studio` 目录联接挂载，做法与其它 `@local/*` 插件一致。

安装后在 **Plugins** 页面确认：

- 插件标题「HTML 工作台」/「HTML Studio」与「窗口 + `<>`」图标显示正常；
- 详情页展示 [docs/DETAIL.md](docs/DETAIL.md) 的内容；
- 新会话中出现 8 个 `dsh_html_*` 工具与 `dsh-html-studio` 技能。

## 配置

`cordis.patch.yml` 插入一行；`id` 是内部行 key，`name` 是 npm 包名：

```yaml
- insert:
    - id: dsh-html-studio
      name: dsh-html-studio
      config:
        port: 43217
        openBrowser: never
```

| 字段 | 含义 | 取值 |
|---|---|---|
| `port` | 工作台服务优先端口 | 1024–65535，默认 43217；被占用时自动递增/回退随机端口 |
| `openBrowser` | 打开工作台时是否拉起系统浏览器 | `never`（默认，主面板 iframe）或 `system` |

非法配置会让插件激活失败并在 Plugins 页显示原因。

## 工具

| 工具 | 作用 |
|---|---|
| `dsh_html_open` | 启动/复用工作台服务，返回带凭证的 URL（主面板已内嵌，提示用户点左侧栏「HTML 工作台」） |
| `dsh_html_upsert_page` | 写入/更新 HTML 页面（省略 id 默认 `index`；传其他 id 可新建/更新其他页面；可内联资源） |
| `dsh_html_get_state` | 读取当前页面、设计风格、主题映射状态、选中项、批注数、工作台 URL |
| `dsh_html_style` | 列出/查看/锁定/切换风格（`unmap` 移除主题映射覆盖层，可传 `page_id` 只移除该页），取原型/模板/交互，或 `action=codegen` 导出代码 |
| `dsh_html_check_style` | 只读检查页面是否符合当前风格（主题映射页面按覆盖后的变量判断皮肤属性） |
| `dsh_html_design_system` | 设计系统创建/反抽取/导入/导出/删除 |
| `dsh_html_audit` | 设计契约、可访问性、视觉基线/回归/漂移、多尺寸截图评审；`action=clean` 清理审计产物（默认预览） |
| `dsh_html_comments` | 元素批注：列出/解决/重开/删除 |

工具名是 API 稳定标识；参数/返回结构以 Host 注册的 schema 为准。所有路径参数受工作区边界约束。

## 设计模式

1. 点输入框左侧常驻的「设计」chip，或输入 `/htmlstudio` 回车；
2. 选「自由探索」或一套风格（内置或工作区自定义）；选中即进入设计模式，不会切走对话；
3. 风格锁定到 `.dsh-html-studio/project.json`，chip 变成「设计 · 风格名」；
4. 发送需求，工作台面板自动打开，代理生成的页面自动套用该风格；
5. 工作台左下角悬浮球继续对话；工具条可刷新、系统浏览器打开、退出设计模式。

## 数据与目录

只读写当前工作区：

```text
.dsh-html-studio/
├── project.json        # 页面/风格/批注（保留兼容字段）
├── pages/*.html        # 页面 HTML（默认 index.html）
├── selection.json      # 当前选中
├── url.txt             # 最近一次工作台地址
├── library/            # 工作区自定义设计系统/品牌包
├── exports/            # 代码生成产物
└── audit/              # 视觉基线、漂移快照、评审报告
```

与原「画布」插件的 `.dsh-canvas/` 完全隔离；卸载插件不会删除工作区数据。

## 安全与隐私

- 服务只绑定 `127.0.0.1`，优先端口 43217；非本机请求拒绝。
- URL 凭证只经 fragment 交付，页面存入 `sessionStorage`，API 请求用 `Authorization: Bearer`；同源时也写 HttpOnly cookie。
- 页面 iframe 的 `GET /page/*` 支持 `secret` 查询参数（仅此路径），响应带 `Referrer-Policy: no-referrer`；页面在 `sandbox` 中渲染，CSP 限制外链。
- 所有工作区写入经过路径边界检查（拒绝符号链接/目录联接逃逸）。
- 不发送遥测；不访问工作区外文件。

## 开发

```bash
npm ci
npm run typecheck      # Host + Web 类型检查
npm run build          # dist/index.mjs、dist/client.js、dist/web、dist/design
npm test               # 测试
npm run check:bundle   # 清单/patch/locale/icon/SKILL/8 工具 + 技能 + 4 路由
npm run check:pack     # npm pack 真实发行清单（含 cordis.patch.yml，不得含 .map）
```

## 目录结构

```text
src/
├── dsh/            # Host bundle：apply、工具桥、技能、/dsh-html-studio/* 路由
├── server.ts       # 本地工作台服务、认证、SSE、静态资源
├── tools.ts        # 领域工具实现
├── project.ts      # 项目/页面/选中/批注
├── design*.ts      # 风格、设计系统、代码生成
├── themeMap.ts     # 服务端 CSS 主题映射层（硬编码皮肤值 → --ts-* 覆盖块）
├── audit/          # 契约/可访问性/视觉/评审
└── browser.ts      # 无头浏览器启动辅助（审计复用）
client/src/         # DSH Web 客户端：主面板工具条、侧栏入口、chip、悬浮球
web/src/            # HTML 工作台 SPA（页面列表 + 单页预览）
skills/SKILL.md     # dsh-html-studio 技能
design-systems/     # 内置原型/方向/组件/图标
scripts/            # 构建、校验、发布门禁
test/               # 单元/契约/E2E
```

## 故障排查

- **工作台显示授权错误 / `project 404`**：先刷新工作台（工具条刷新或 Ctrl+F5）；仍不行重启 DSH。
- **审计提示找不到浏览器**：设置 `DSH_CANVAS_BROWSER` 指向 Chrome/Edge，或安装浏览器后重试。
- **端口被占用**：服务会自动递增/回退随机端口；也可在 `cordis.patch.yml` 改 `port`。
- **插件激活失败**：看 DSH 日志与 `npm run check:bundle`、`npm run check:pack`。

## 相关文档

- [docs/DETAIL.md](docs/DETAIL.md) — 架构、数据、安全、工具细节
- [skills/SKILL.md](skills/SKILL.md) — 代理使用工作台的技能说明
- [release/](release/) — 版本发布说明
- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) — 第三方组件清单

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。第三方组件许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

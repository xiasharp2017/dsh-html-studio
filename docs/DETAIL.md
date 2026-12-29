# HTML 工作台（dsh-html-studio）

HTML 设计工作台：把自包含 HTML 写入工作区页面（默认 id `index`），在 DSH 主面板全屏查看；
左侧页面列表可保存并切换多个页面，右侧同一时刻只预览一个页面。
支持点选元素检查器、批注、设计风格（可点选切换）、实时刷新、设计审计与生产代码生成，底部导出当前页 HTML / PNG。

由 `dsh-lan-canvas`（原「画布」插件）改造而来：去掉了画布层（React Flow、节点/连线、
平移缩放、顶栏/右键菜单、画布截图与多页 ZIP 导出）与 `dsh_html_arrange` 工具，改为单页预览 +
左侧页面列表（手动收起、悬停删除）、底部导出栏与可点击风格菜单；并加入服务端主题映射覆盖层
（切换前先预览确认、按页移除/恢复映射、导出 HTML 可选是否包含映射，映射覆盖页面自定义变量、
渐变、半透明与 SVG 配色）以及一键复制 AI 改写请求。`1.0.0` 为首个正式版，`1.0.1` 为补丁版，当前 `1.0.2` 新增侧栏宽度拖动、页面标题重命名与画布对话面板的完整对话能力。
数据目录 `.dsh-html-studio/`、端口 `43217`、路由 `/dsh-html-studio/*`、工具前缀 `dsh_html_*`、
技能名 `dsh-html-studio` 均为独立标识，可与原画布并存。

## 安装后你会看到

- 左侧栏多一个「HTML 工作台」入口（窗口 + `<>` 图标），点开是主面板整页 HTML；
- 新会话里多出 8 个 `dsh_html_*` 工具与 `dsh-html-studio` 技能；
- 输入框左侧常驻「设计」入口；`/htmlstudio` 命令弹出设计风格选择器。

## 工作台交互

- 当前页面以 iframe 全屏预览（`.single-page__iframe`，`sandbox="allow-scripts"`，无同源权限）；
- 有页面时左侧显示页面列表（标题、尺寸、当前页高亮），可点击切换、头部按钮收起、悬停垃圾桶按钮确认删除；收起后左上角保留展开把手；
- 无页面时显示空态引导；有页面时左侧页面列表底部显示可点选的风格入口（侧栏收起时位于左上角展开把手旁），底部居中显示「导出 HTML」「导出 PNG」按钮；
- 主题映射状态：存在覆盖层时，左侧页面列表底部显示「已映射 N 处 · 跳过 M」与「移除映射」按钮（保留风格锁定）；有映射的页面行带「映射 N」徽标，悬停显示「解除映射」只移除该页映射；侧栏收起后左上角紧凑风格按钮显示「映射 N」徽标；刷新工作台后状态从页面数据恢复；
- 风格菜单首项「自由发挥」（解除锁定与主题映射，保留页面旧样式块），其后列出内置与工作区自定义风格；底部提示也可在对话中让 AI 设定；选择任一风格（含自由发挥）先弹出只读预览框，列出更新页数、每页映射/跳过数量、跳过原因与覆盖 CSS 片段，确认后才会写入，取消/Esc 不修改任何文件；菜单底部显示主题映射状态（含每页映射/跳过明细与每页「移除」按钮），提供「移除映射」「重新映射」；未应用时（已锁定风格）提供「应用映射」；有未 token 化或仍有跳过项的页面时提供「复制 AI 改写请求」；
- 导出均为当前预览页：HTML 默认含当前主题映射覆盖块（不注入探针），当前页有映射时点击「导出 HTML」可弹出选项选择「含当前风格映射」或「不含映射（原始硬编码）」；PNG 为按页面逻辑尺寸整页截图（2x，直接返回 Blob，不落盘，包含映射效果）；
- 点选页面元素 → 右侧浮出检查器（页面/元素、xpath、复制修改请求、元素批注），关掉后重新点选即可再开；
- 批注：在检查器内添加，探针在页面内按 xpath 画编号图钉；AI 用 `dsh_html_comments` 读取/解决；
- 外链不打开、页面内跨页跳转被禁用（切页请用左侧页面列表），提示并高亮本页可交互元素；脚本跳到不存在页面时恢复 iframe（10 秒内最多 3 次）；
- 主会话改稿后 SSE 推送 `project` 事件，页面 iframe 自动重新加载。

## 设计模式

1. 点输入框左侧「设计」chip（或输入 `/htmlstudio` 回车），选择「自由探索」或一套内置/自定义风格。
2. 选中即进入设计模式（不切走对话），chip 显示「设计 · 风格名」。
3. 发送需求后，工作台面板自动打开。
4. 左下角悬浮球显示代理运行态/待处理，点击在工作台上弹出/收起对话浮窗；浮窗右上角可回完整对话。
5. 退出：chip 菜单「退出设计模式」，或工具条「退出设计模式」。

## 工具（8 个）

| 工具 | 用途 |
|---|---|
| `dsh_html_open` | 启动/复用本工作区工作台服务，返回工作台 URL |
| `dsh_html_upsert_page` | 写入/更新页面（HTML / 标题；省略 id 默认 `index`；传其他 id 可新建/更新页面；可选资源内联） |
| `dsh_html_get_state` | 读取页面、设计风格、主题映射状态、当前选中项、批注与工作台 URL |
| `dsh_html_style` | 列出/查看/锁定/切换风格（`unmap` 移除自动主题映射），取原型/模板/交互，或导出生产代码 |
| `dsh_html_check_style` | 只读检查页面是否符合当前风格（主题映射页面按覆盖后的变量判断皮肤属性） |
| `dsh_html_design_system` | 自定义设计系统：创建/查看/删除、反抽取、仓库主题导入、品牌包 |
| `dsh_html_audit` | 设计契约、可访问性、视觉回归、设计漂移、截图评审与审计产物清理 |
| `dsh_html_comments` | 读取/处理页面元素批注 |

## 主题映射层（`src/themeMap.ts`）

- 切换/锁定风格时，服务端纯函数扫描页面自身 `<style>` 与内联 `style`，生成后置 `<style id="dsh-theme-map" data-dsh-theme-map="1" data-style="…" data-mapped="N" data-skipped="M">` 覆盖块；不改原 CSS，切回自由发挥或 `dsh_html_style action=unmap` 可整块移除。
- 白名单属性：`color`、`background`/`background-color`/`background-image`（渐变逐层映射颜色停止点）、`border*`/`outline*`（仅替换颜色 token）、`border-radius`、`font-family`、`box-shadow`、`fill`/`stroke`/`stop-color`/`flood-color`、`text-decoration-color`/`-webkit-text-fill-color`/`caret-color`/`accent-color`/`column-rule*`；布局、宽高、字号、间距不动。
- 页面自定义 CSS 变量（`--brand: #3b6ef5` 等实色声明）：按 `var(--brand)` 的主要使用场景（文字/背景/边框）映射到对应语义的 `--ts-*` 变量，覆盖块后置声明保持同一变量名，引用处无需改动；引用 `var()`/渐变/图片的变量声明不映射。
- 半透明颜色映射为 `color-mix(in srgb, var(--ts-*) N%, transparent)`，保留原透明度；内联 `<svg>` 的 `fill`/`stroke`/`stop-color` 呈现属性与 SVG 选择器内的 CSS 属性同样映射（加 `data-dsh-tm` 标记覆盖）。
- 保留 `@media` / `@supports` / `@container` / `@layer` 上下文；跳过已有 `var()`、`url()` 图片背景、`@keyframes` 与无法识别的颜色函数，计入 `skipped`。
- 内联 `style` 与 SVG 呈现属性用 `data-dsh-tm="n"` 标记 + `[data-dsh-tm="n"]{… !important}` 覆盖；移除映射时一并清理标记，恢复原页面。
- 语义归类依据颜色亮度/饱和度/色相及选择器上下文（body/html、h1–h6、button/btn 等），只使用目标风格 manifest 中实际存在的 `--ts-color-*` / `--ts-font-*` / `--ts-radius-*` / `--ts-shadow-*` 变量（带回退）。
- 锁定风格时新写入的硬编码页面也会自动套用映射；token 化页面映射数为 0，不生成覆盖块。
- 工作台与 AI 状态：`GET /api/project` 返回由页面覆盖块汇总的 `themeMap`（`{ mapped, skipped, pages }`，每页含 `tokenized` 标记）；`dsh_html_get_state` 与当前风格的 `dsh_html_style action=get` 会附带映射数量、涉及页面与回退方式。
- 按页移除/恢复：`POST /api/theme-map` 支持可选 `pageId`（`remove`/`apply` 只处理该页）；`dsh_html_style action=unmap` 也支持 `page_id`。
- 改写请求：`GET /api/tokenize-request?ws=&page=`（`page` 可选）返回 `{ styleId, styleName, pages, text }`，`text` 是可粘贴到对话的「让 AI 把未 token 化页面改写为 token 页面」请求；风格菜单的「复制 AI 改写请求」按钮调用它。
- 先预览后写入：`POST /api/design-style-preview`（body `{ ws, styleId }`）只计算不写盘，返回每页 `mapped/skipped/applied/changed/tokenized`、跳过明细与截断的覆盖 CSS；工作台确认后才调用 `POST /api/design-style` 写入。
- 风格检查：`dsh_html_check_style` 会遮蔽主题映射覆盖块，按覆盖后的变量判断颜色/字体/圆角（不再误报原始硬编码皮肤值），不再把页面自己声明的自定义变量当作未知 token；未映射的间距、图标、组件与跳过项仍会报告，并在报告顶部说明覆盖/跳过数量与复制改写请求入口。

## 数据与安全

- 项目数据只写工作区的 `.dsh-html-studio/`（`project.json`、`pages/*.html`、`library/`、`exports/`、`audit/`）。
- 服务只绑定 `127.0.0.1`，优先端口 43217（占用时递增 20 次后回退随机端口）；
  URL 的 `#secret` 只经 fragment 交付，页面保存到 `sessionStorage` 并用 `Authorization: Bearer` 访问 API；
  iframe 的 GET `/page/*` 支持 `secret` 查询参数（仅此路径），响应带 `Referrer-Policy: no-referrer`。
- `GET /api/page-html?ws=&id=` 返回未注入探针的原始页面 HTML（供「导出 HTML」；`map=0` 时剥离主题映射覆盖块与内联标记），同样要求 Bearer 凭证。
- `POST /api/design-style-preview`（body `{ ws, styleId }`）只读预览切换结果；`POST /api/design-style`（body `{ ws, styleId }`，`null`/`free` 为自由发挥）切换项目风格，响应含 `pageUsage`（`{ id, title, tokenized }[]`）与 `themeMap`（`{ mapped, skipped, pages }`，服务端主题映射统计）；`GET /api/project` 同时返回 `themeMap` 汇总；`POST /api/theme-map`（body `{ ws, action: 'remove' | 'apply', pageId? }`）移除或按当前锁定风格重建映射覆盖块（不传 `pageId` 为全部页面）；`GET /api/tokenize-request` 生成 AI 改写请求；`POST /api/page-delete`（body `{ ws, id }`）删除页面及其批注/简报；`POST /api/page-png`（body `{ ws, id }`）返回当前页 PNG；以上写操作均要求 `x-dsh-html-studio: 1` 头与 Bearer 凭证。
- DSH 侧 4 条路由（`/dsh-html-studio/*`）通过 `ctx.inject(['webServer'])` 等服务就绪后注册，全部经 Host/Origin 检查与浏览器认证。
- 变更路由要求自定义头 `x-dsh-html-studio: 1`，跨源请求无法携带，防 CSRF。
- 所有文件读写经 `src/paths.ts` 的边界校验：拒绝越界、符号链接与目录联接。
- 工具错误经 `reportError` 脱敏；插件运行期不依赖任何 `@deepseek-ai/*` 包。

## 已知边界

- 主面板工作台用 iframe 承载独立 SPA，切换面板会重载 iframe；选中/批注由 `project.json` 与 `selection.json` 恢复。
- 设计模式状态是进程内状态；DSH 重启后需重新开启（风格仍锁定在项目文件里）。
- 页面内 `<a href>` 跨页跳转不支持：点击只提示并高亮可交互元素，请改用页内状态切换或左侧页面列表。
- 主题映射仍是受控启发式：`url()` 图片背景、引用 `var()`/渐变的页面自定义变量、无法识别的颜色函数（`color-mix`/`oklch` 等直接写在页面里的值）与 `@keyframes` 不映射，计入 `skipped`（或保持原样）；JS 动态绘制的 canvas/图表配色无法映射，需改写为 token；半透明映射使用 `color-mix()`，需要较新的 Chromium/现代浏览器；SVG 渐变 `url(#id)` 呈现属性保持原样。
- 若宿主阻止 iframe 嵌入，可在插件配置里设 `openBrowser: system`，改用系统浏览器打开。
- 工作台内对话是锚定在左下悬浮球上方的悬浮窗（约 440×590），消费宿主 `userQuestions` 与待处理审批；
  只支持文本消息与提问/审批（附件、@ 引用在完整对话里操作）。

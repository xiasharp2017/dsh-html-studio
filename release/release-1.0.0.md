# dsh-html-studio v1.0.0 发布说明

> 仓库 `xiasharp2017/dsh-html-studio` 的首个正式版本（tag `v1.0.0`，npm `dsh-html-studio@1.0.0`）

## 一、简介

`dsh-html-studio` 是 DeepSeek Harness（DSH）的单页 HTML 设计工作台插件：代理通过 8 个
`dsh_html_*` 工具把自包含 HTML 页面写入工作区，人在主面板里全屏预览、点选元素、写批注，
在左侧页面列表底部切换设计风格，并可导出当前页 HTML / PNG。

本插件由画布插件 `dsh-lan-canvas`（原「画布」插件）改造而来：去掉了画布层（React Flow、
节点/连线、平移缩放、顶栏、右键菜单、画布截图与多页 ZIP 导出）与 `dsh_html_arrange` 工具，
改用独立的数据目录、端口、路由、工具前缀与技能名，可与原画布插件并存且互不影响。

## 二、主要功能

### 1. 单页预览与页面管理

- 左侧页面列表列出工作区全部 HTML 页面，可手动收起、点击切换、悬停删除；右侧同一时刻只预览一个页面（默认优先 `index`）。
- 页面在 `sandbox="allow-scripts"` iframe 中运行；无页面时显示空态引导。
- 数据目录 `.dsh-html-studio/`，端口 `43217`，路由 `/dsh-html-studio/*`。

### 2. 点选检查器与批注

- 点击页面内元素由探针桥回传（xpath、标签、文本、计算样式），右侧浮出检查器。
- 可复制修改请求、添加/解决/删除批注；SSE 在代理改稿后实时刷新页面。
- 主会话悬浮球显示代理运行态/待处理，可直接在工作台继续会话；输入框常驻「设计」入口与 `/htmlstudio` 命令。

### 3. 设计风格与主题映射覆盖层

- 内置设计风格；支持从 HTML/CSS/URL 反抽取、从 shadcn/AntD 主题导入、导出/导入品牌包。
- 锁定风格后写入的页面自动注入 token 与组件样式；切换风格只替换注入块，不改写页面原 CSS。
- 对硬编码页面，服务端生成可移除的 `<style id="dsh-theme-map">` 覆盖块，把颜色、字体、圆角、阴影、渐变、半透明颜色与 SVG 配色映射到当前风格的 `--ts-*` 变量；页面自定义 CSS 变量（如 `--brand`）也按其用途映射到语义变量。
- 映射范围：纯色、`color-mix` 半透明、`linear/radial/conic/repeating` 渐变色标、SVG 选择器与 `fill/stroke/stop-color/flood-color` 呈现属性。
- 切换风格（含自由发挥）前先弹出只读预览框，列出更新页数、每页映射/跳过数量、跳过原因、缺失图标与覆盖 CSS 片段，确认后才写入；取消 / Esc / 点遮罩不修改任何文件。
- 映射管理：左侧页面列表底部显示「已映射 N 处 · 跳过 M」与「移除映射」；每页行带「映射 N」徽标与悬停「解除映射」；风格菜单内可按页移除/恢复、全局移除/重新映射，并可一键「复制 AI 改写请求」把未 token 化页面交给 AI 改写。
- 无法映射的内容（图片 `url()` 背景、`@keyframes` 内部、JS 动态绘制的 canvas 等）保留原样并计入跳过，由 `dsh_html_check_style` 报告提示。

### 4. 审计、代码生成与导出

- 设计契约、可访问性、视觉回归、设计漂移、多尺寸截图评审；`dsh_html_style action=codegen` 导出 React / CSS / Tailwind / shadcn / AntD / iOS / Android / 小程序代码。
- 导出当前页 HTML（不注入探针；有映射时可选「含当前风格映射」或「不含映射（原始硬编码）」）与 PNG（整页 2x 截图，包含映射效果）。
- 8 个 Host 工具：`open / upsert_page / get_state / style / check_style / design_system / audit / comments`；附带 `dsh-html-studio` 技能。

## 三、兼容性与环境要求

- Node.js `>=24.22.1 <27`。
- DSH：`>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0`（已在 `0.3.0-rc.1` 上验证）。
- 数据目录、端口 `43217`、路由 `/dsh-html-studio/*`、工具前缀 `dsh_html_*`、技能名 `dsh-html-studio` 均为独立标识。
- 半透明颜色映射依赖 `color-mix()`（Chrome/Edge 111+ 等现代浏览器）；旧浏览器会忽略该覆盖声明并保留原样式。
- 许可证 Apache-2.0；第三方组件许可见 `THIRD-PARTY-NOTICES.md`（构建时由 `scripts/gen-third-party.mjs --check` 校验）。

## 四、验证结果

| 项 | 结果 |
|---|---|
| TypeScript 检查（host / web） | 通过 |
| 构建 `scripts/build.mjs` | 通过：`dist/index.mjs`、`dist/client.js`、`dist/web/*`、`dist/design/**` |
| Bundle 自检 `scripts/check-bundle.mjs` | 通过：`dsh-html-studio@1.0.0`，8 个工具 + 技能 + 4 条路由 |
| 第三方声明 `gen-third-party.mjs --check` | 通过：23 个组件不变 |
| 打包检查 `scripts/check-pack.mjs` | 通过 |
| 全量测试 `node --test "test/**/*.test.mjs"` | 通过 |
| `scripts/verify-web.mjs` | 42 项全部 PASS |
| 发布门禁 `validateReleaseFiles(root, 'v1.0.0')` | 通过 |

## 五、来源与致谢

- 由 `lanlan0811/dsh-lan-canvas` 改造而来，保留原 Apache-2.0 许可与第三方组件许可声明。
- 本仓库 `1.0.0` 起为 `xiasharp2017/dsh-html-studio` 的独立发布线，历史版本说明（原画布 v0.1.0 ~ v1.2.0 与前序 0.1.0 ~ 0.4.1 试用版本）不再随仓库分发。

## 六、重启 DSH 后的验证清单

1. 打开「HTML 工作台」，确认左侧页面列表、点选检查器、批注与悬浮球可用。
2. 点击底部风格入口切换风格：先出现预览确认框（页面映射/跳过统计与覆盖 CSS），取消不写盘，确认后生效。
3. 硬编码页面含渐变、半透明、自定义变量或 SVG `fill` 时，切换后视觉随风格变化。
4. 侧栏「映射 N」徽标悬停「解除映射」只恢复该页；风格菜单内每页「移除」同理；「应用映射」可恢复。
5. 风格菜单「复制 AI 改写请求」可复制改写请求；对已 token 化页面不显示该按钮。
6. 有映射时点击「导出 HTML」弹出「含当前风格映射 / 不含映射（原始硬编码）」两项。

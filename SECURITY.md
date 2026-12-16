# 安全策略

## 支持范围

只维护最新发布版本（见 `package.json` 的 `version` 与 `release/` 下的发布说明）。
报告前请先确认问题在最新版本上仍可复现；旧版本请先升级。

## 报告漏洞

**请不要用公开 Issue 报告安全问题。** 请使用 GitHub 的私密漏洞报告：

<https://github.com/xiasharp2017/dsh-html-studio/security/advisories/new>

（仓库 **Security** → **Advisories** → **Report a vulnerability**）

报告里请包含：

- 受影响的版本（`dsh-html-studio@x.y.z`）与 DSH 版本；
- 复现步骤或最小复现脚本（含 `cordis.patch.yml` 配置）；
- 影响面（能读到什么、能写到什么、是否需要本机用户交互）；
- 若有，你建议的修复方向。

## 响应约定

- 3 个工作日内确认收到；
- 修复随下一个补丁版本发布，并在对应 advisory 与 `release/release-<版本>.md` 中说明；
- 修复前不会在公开渠道披露细节。

## 安全边界（设计与已知取舍）

- 画布服务只监听 `127.0.0.1`（默认端口 43117，占用时递增/回退随机端口），非本机 Host 一律拒绝。
- 画布 URL 的凭证只经 `#fragment` 交付，页面存 `sessionStorage`，API 用 `Authorization: Bearer`；比较用 `timingSafeEqual`。`GET /page/*` 额外支持 `secret` 查询参数（仅此路径），响应带 `Referrer-Policy: no-referrer`。
- 所有工作区写入经 `src/paths.ts` 的边界校验：越界、符号链接、Windows 目录联接一律拒绝，写入用独占创建的随机临时文件 + rename。
- 页面原型在 `sandbox="allow-scripts"` 的 iframe 中渲染（无 `allow-same-origin`，opaque origin），只能经 `postMessage` 与画布通信；原型 HTML 属于**不可信输入**。
- 从 URL 反抽取设计 token 时经 `src/netFetch.ts` 的 SSRF 防护（禁内网/回环地址）。
- 插件不发送遥测，不读写工作区 `.dsh-html-studio/` 以外的文件（用户显式指定的导出/导入目录除外）。

**不在范围内**：把服务端口自行转发/暴露到公网、在不可信工作区里运行他人原型 HTML 后的自我 XSS（这类代码只能影响该 sandbox iframe），以及 DSH 宿主自身或其官方插件的漏洞——请报告给对应项目。

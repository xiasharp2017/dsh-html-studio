# 上架 DSH 插件市场（awesome-dsh-plugin）PR 材料

条目文件：`market/xiasharp2017__dsh-html-studio.yml`
目标仓库：`awesome-dsh-plugin/awesome-dsh-plugin`
发布账号：`xiasharp2017`

> 原画布插件仓库 `lanlan0811/dsh-lan-canvas` 及其市场条目 `data/plugins/lanlan0811__dsh-lan-canvas.yml` 属于原作者，不是本账号的条目，**不要修改或删除它**。本条目是 `xiasharp2017/dsh-html-studio` 的独立新条目。

## 前置步骤（按顺序）

1. **GitHub 仓库 `xiasharp2017/dsh-html-studio`**（已创建）：

   Public，仓库内只有 `main` 分支的单一初始提交（`v1.0.0`），以及标签 `v1.0.0`。

   About：
   - Description：`Single-page HTML design workbench for DeepSeek Harness: embedded preview, in-place annotation, design-style switching with automatic CSS variable mapping, HTML/PNG export.`
   - Topics：`dsh-plugin`、`dsh`、`deepseek-harness`、`html`、`ui`、`ai`

   本地远端已改为新仓库地址：

   ```bash
   git remote -v
   # origin  git@github.com:xiasharp2017/dsh-html-studio.git
   ```

2. **推送 main**（已完成：本地 `main` 已重写为单一初始提交 `dsh-html-studio v1.0.0：初始版本`，并强制覆盖远端的旧历史）：

   ```bash
   git push --force -u origin main
   ```

   等 GitHub Actions 的 `CI` 在 `main` 上跑通。

3. **发布 npm 1.0.0**（用官方 registry，不要走镜像）：

   ```bash
   npm login
   npm publish --access public --registry https://registry.npmjs.org
   ```

   发布后确认 `https://registry.npmjs.org/dsh-html-studio` 的 `dist-tags.latest` 为 `1.0.0`，且 `dist.tarball` 能下载。

4. **推送 tag**：

   ```bash
   git push origin v1.0.0
   ```

   等 Release 工作流校验 `GITHUB_REPOSITORY=xiasharp2017/dsh-html-studio`、npm 版本和 `main` CI 后，创建 Release 并附上 `dsh-html-studio-1.0.0.tgz`。

## 市场目录 PR

只新增本账号的条目。**不要手改 README**（由脚本生成）。

- 新增：`data/plugins/xiasharp2017__dsh-html-studio.yml`（内容复制本仓库 `market/xiasharp2017__dsh-html-studio.yml`）

PR 标题：

```text
Add xiasharp2017/dsh-html-studio
```

PR 正文：

```markdown
Add `xiasharp2017/dsh-html-studio`, a single-page HTML design workbench plugin for DeepSeek Harness.

- Repository: `https://github.com/xiasharp2017/dsh-html-studio`
- Package name: `dsh-html-studio` (npm), plugin id / skill / routes / data dir all use `dsh-html-studio`
- Declares `dsh.bundle.patch: ./cordis.patch.yml` and `engines.dsh`
- Features: embedded page preview, in-place element annotation, design-style switching with automatic CSS variable mapping (removable overlay, per-page removal, preview before apply), token usage checks, HTML/PNG export
- Category: `ui`

Files changed:
- add `data/plugins/xiasharp2017__dsh-html-studio.yml`
```

提 PR 的命令（先在网页把 `awesome-dsh-plugin/awesome-dsh-plugin` Fork 到 `xiasharp2017` 名下）：

```bash
git clone https://github.com/xiasharp2017/awesome-dsh-plugin.git
cd awesome-dsh-plugin
git remote add upstream https://github.com/awesome-dsh-plugin/awesome-dsh-plugin.git
git fetch upstream
git checkout -b add-xiasharp2017-dsh-html-studio upstream/main
cp /path/to/dsh-html-studio/market/xiasharp2017__dsh-html-studio.yml data/plugins/
git add data/plugins/xiasharp2017__dsh-html-studio.yml
git commit -m "Add xiasharp2017/dsh-html-studio"
git push origin add-xiasharp2017-dsh-html-studio
```

然后在 GitHub 上向 `awesome-dsh-plugin/awesome-dsh-plugin` 的 `main` 开 PR。CI 会校验 manifest、仓库年龄、YAML 与 README 生成；合并后索引通常一天内重建。

## 可选

- 若之后不发布 npm 版本，可给条目加 `tarball:` 指向 GitHub Release 的 `.tgz`（注意版本化文件名要钉住 tag，不要用 `latest/download/`）。
- 其他社区目录（dshpluginhub.ai、dsh.so、dshbazaar.io、duink.com 等）会自动抓取 `dsh-plugin` topic 与 npm，无需手动提交。

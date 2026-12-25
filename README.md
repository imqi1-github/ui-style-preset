# UI Style Preset（侧边栏风格预设）
> **注意**：本扩展通过打补丁的方式修改 VS Code 安装目录里的文件（`workbench.desktop.main.css`、`workbench.desktop.main.js`、`sessions.desktop.main.*`、webview `index.html`、`product.json` checksums），安装前请知悉并在卸载/更新前阅读“卸载与还原”。修改前会自动备份原始文件到 `~/.vscode-ui-style-preset/backups/`。


仿 `subframe7536.custom-ui-style`（Custom UI Style）的本地扩展：把此前手写在 `settings.json`
里的全部自定义 CSS 收进预设文件，用**一条设置项**切换侧边栏风格。

## 设置项

| 设置项 | 说明 |
| --- | --- |
| `uiStylePreset.sidebarStyle` | 侧边栏风格：`vscode` = VSCode 原生；`jetbrains` = 仿 JetBrains IDE 竖向侧边栏风格 |
| `uiStylePreset.font.monospace` | 全局等宽字体（留空不修改） |
| `uiStylePreset.font.sansSerif` | 全局无衬线字体（留空不修改） |
| `uiStylePreset.webview.stylesheet` | 注入 webview（Markdown 预览等）的 CSS 对象 |
| `uiStylePreset.webview.enable` | 是否注入 webview 样式，默认 `true` |
| `uiStylePreset.webview.removeCSP` | 是否移除 webview 的 CSP 限制，默认 `true` |
| `uiStylePreset.watch` | 设置变更后自动应用，默认 `true` |

示例：

```jsonc
{
  "uiStylePreset.sidebarStyle": "jetbrains",
  "uiStylePreset.font.monospace": "'PingFang SC', 'PingFang' ,'Microsoft YaHei'",
  "uiStylePreset.font.sansSerif": "'PingFang SC', 'PingFang' ,'Microsoft YaHei'"
}
```

在命令面板中还有两个命令：

- `UI Style Preset: 应用当前预设`（`uiStylePreset.apply`）：应用后弹提示，弹出提示框可选「确定」（稍后自行重启）或「重启」（立即重载窗口）
- `UI Style Preset: 移除预设（还原为未注入状态）并重新加载窗口`（`uiStylePreset.rollback`）

## 预设存放位置

- `presets/jetbrains-sidebar.css`：仿 JetBrains 竖向侧边栏风格的全部本地 CSS（88 条规则，与之前 `custom-ui-style.stylesheet` 内容一致）。
- 以后新增风格：在 `presets/` 放一个新的 CSS 文件，在 `src/core/patch.js` 的 `PRESET_FILES` 与 `package.json` 的 `sidebarStyle.enum` 里各加一项即可。

### 右侧边栏收起时的三点拉杆

右侧边栏收起为窄轨时，窄轨左侧分隔线上会有可拖动的三点拉杆（和左侧侧边栏收起后的拉杆对应）：

- CSS 预设把外层 SplitView 里处于 `maximum` 状态的右侧 sash 移到窄轨左侧并显示 `::after` 三点。
- JS 补丁（仅 `jetbrains` 预设启用，切回 `vscode` 自动还原）：把 `workbench.parts.auxiliarybar` 的 `snap` getter 在隐藏时也返回 `true`，并让 `SplitView.updateSashEnablement` 在隐藏 snap 视图旁允许 sash 进入 `maximum` 状态（否则 VS Code 会把该 sash 置为 `disabled`，拉杆和拖动都不存在）。
- 实测拖住该拉杆向左拖动可把右侧边栏拉出来；不操作时鼠标移开后三点自动隐藏。

## 工作原理（与 custom-ui-style 相同的打补丁思路）

1. 扩展启动时（`onStartupFinished`）或相关设置变化时，读取 `uiStylePreset.sidebarStyle`。
2. 如果选中的是内置风格，就把 `presets/<风格>.css` 拼成一段带标记的 CSS：

   ```css
   /* UI Style Preset Start */
   ...预设 CSS...
   /* UI Style Preset End */
   ```

   追加到 VS Code 的 `resources/app/out/vs/workbench/workbench.desktop.main.css`（Web 版为 `workbench.web.main.css`）。
3. 同时按 `uiStylePreset.font.*` 生成字体 CSS 写入 workbench / sessions 的 CSS，并替换 `workbench.desktop.main.js`、`sessions.desktop.main.js` 里的默认字体字符串；按 `uiStylePreset.webview.*` 给 webview 的 `pre/index.html` 注入样式并处理 CSP。
4. 修改前把每个文件的原始内容备份到 `~/.vscode-ui-style-preset/backups/<appRoot 哈希>/`；`product.json` 里对应文件的 checksums 会同步刷新。
5. 首次遇到某个 `appRoot` 时：
   - 如果安装目录里有 custom-ui-style 留下的 `*.custom-ui-style.*` 备份，用它们作为原始基线；
   - 否则把当前文件（去掉我们/custom-ui-style 注入的块）作为基线。
   - 备份按 `appRoot` 隔离，VS Code 更新到新版本（新的 commit 目录）后会重新抓取基线，不会拿旧版本 CSS/JS 覆盖新版本。
6. `uiStylePreset.sidebarStyle` 切回 `vscode` 时，移除预设 CSS 块并还原辅助栏/右侧 sash 的 JS 补丁（字体 / webview 设置仍按设置生效）；命令 `uiStylePreset.rollback` 则把所有被修改文件完整还原为原始内容。

## 目录结构

```
package.json                扩展清单与设置项定义
presets/jetbrains-sidebar.css  仿 JetBrains 竖向侧边栏预设 CSS
res/icon.png                扩展图标（128×128）
CHANGELOG.md                更新日志
src/core/patch.js           纯 Node 的打补丁引擎（可单测）
src/core/zip.js             零依赖 ZIP 打包（打 VSIX 用）
src/extension.js            VS Code 扩展入口
src/uninstall.js            卸载时还原文件
scripts/build-vsix.js       构建 VSIX
test/patch.test.js          单元测试
.github/workflows/publish.yml  GitHub Actions 自动发布（OIDC Trusted Publishing）
.github/workflows/ci.yml       推送/PR 时跑测试
```

## 开发与构建

零依赖，Node 22+（本机 Node 26）。

```bash
cd A:\vscode-ui-style-preset

node --test "test/*.test.js"   # 跑单元测试
node scripts/build-vsix.js     # 生成 dist/imqi1.ui-style-preset-0.1.0.vsix

# 安装
code --install-extension dist\imqi1.ui-style-preset-0.1.0.vsix
```

安装后在设置里配置 `uiStylePreset.sidebarStyle`，执行命令面板中的
`UI Style Preset: 应用当前预设并重新加载窗口`，或直接重新加载窗口。

## 与 custom-ui-style 共存说明

本扩展与 `subframe7536.custom-ui-style` 修改的是同一批 VS Code 文件，**不要同时启用**：
启用本扩展前请卸载/禁用 custom-ui-style，并把 `custom-ui-style.*` 设置迁移为 `uiStylePreset.*`。
本扩展会识别 custom-ui-style 留下的 `*.custom-ui-style.*` 备份作为原始基线，因此无需手动还原文件。

## 发布到 VS Code 扩展市场（GitHub Actions + Trusted Publishing）

仓库里已带 `.github/workflows/publish.yml`：推一个 `v*` 标签（或手动触发 workflow）→ GitHub Actions 跑测试、构建 VSIX → 用 OIDC Trusted Publishing 执行 `vsce publish --oidc`，不需要 PAT。

首次配置（一次性）：

1. 在 GitHub 创建仓库（仓库 `imqi1-github/ui-style-preset`，public 或 private 均可），把本地仓库推送上去：

   ```bash
   cd A:\vscode-ui-style-preset
   git remote add origin https://github.com/imqi1-github/ui-style-preset.git
   git push -u origin main
   ```

2. 打开 [Marketplace 发布管理页](https://marketplace.visualstudio.com/manage) → **Create publisher**，ID 填 `imqi1`（与 `package.json` 的 `publisher` 一致）。
3. 进入 publisher → **Trusted Publishing** → **Create**：
   - 名称：`Release workflow`
   - Repository owner：`imqi1-github`
   - Repository name：`ui-style-preset`
   - Workflow filename：`publish.yml`
   - Environment：留空
4. 发布：`git tag v0.1.0 && git push origin v0.1.0`，或到 GitHub Actions 页手动运行 **Publish to VS Code Marketplace**。
   - 注意：私有仓库需在创建策略后 48 小时内触发一次，策略才会激活。
5. 之后每次发版：改 `package.json` 的 `version` → 提交 → 推一个新标签，如 `v0.1.1`。

也可以本地手动发布（需 PAT，作为兜底）：`npx @vscode/vsce login imqi1`（粘贴带 Marketplace→Manage 的 PAT）后 `npx @vscode/vsce publish --no-dependencies`；或者直接在发布管理页上传 `dist/*.vsix`。

发布前注意：

- 本扩展会修改 VS Code 安装目录的文件（CSS / JS / webview HTML / product.json checksums），这属于“patch VS Code 安装文件”类扩展；市场允许上架，但建议在 README 顶部明确写出风险与备份位置（见下方“卸载与还原”）。
- 不要同时安装/启用 `subframe7536.custom-ui-style`，两者修改同一批文件；迁移方式见上文。
- VS Code 更新后（安装目录 commit 变化）本扩展会自动按新安装目录重新抓基线并重打补丁。

## 卸载与还原

- 命令面板执行 **UI Style Preset: 移除预设（还原为未注入状态）并重新加载窗口**（`uiStylePreset.rollback`）会还原全部被修改文件。
- 扩展的 `vscode:uninstall` 脚本（`src/uninstall.js`）会在支持卸载脚本的环境下自动执行同样的还原；注意 VS Code 命令行 `--uninstall-extension` 不会执行 `vscode:uninstall`，命令行卸载前请先在窗口里执行 rollback 命令。
- 原始文件备份在 `~/.vscode-ui-style-preset/backups/<安装目录哈希>/`；状态在 `~/.vscode-ui-style-preset/state.json`。
- VS Code 重新安装/更新覆盖安装目录后，补丁会消失，重新打开窗口时扩展会自动重新应用。

## 许可

MIT。打补丁思路与部分实现参考 [subframe7536/vscode-custom-ui-style](https://github.com/subframe7536/vscode-custom-ui-style)（MIT）。

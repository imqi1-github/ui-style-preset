# VSCode UI Style Preset（侧边栏风格预设）

用一条设置项切换侧边栏风格：`vscode` = VS Code 原生，`jetbrains` = 仿 JetBrains IDE 的竖向侧边栏（右侧栏竖排、收起为窄轨）。全部样式都是本地 CSS，放在 `presets/jetbrains-sidebar.css`。

> **注意**：本扩展会直接修改 VS Code 安装目录里的文件（workbench 的 CSS / JS 等）。修改前原始文件会自动备份到 `~/.vscode-ui-style-preset/backups/`，可用下面的 rollback 命令还原。不要与 `subframe7536.custom-ui-style` 同时启用，两者改的是同一批文件。

## 设置项

| 设置项 | 说明 |
| --- | --- |
| `vscodeUiStylePreset.sidebarStyle` | 侧边栏风格：`vscode` / `jetbrains` |
| `vscodeUiStylePreset.font.monospace` | 全局等宽字体（留空不修改） |
| `vscodeUiStylePreset.font.sansSerif` | 全局无衬线字体（留空不修改） |
| `vscodeUiStylePreset.webview.stylesheet` | 注入 webview（Markdown 预览等）的 CSS 对象 |
| `vscodeUiStylePreset.webview.enable` | 是否注入 webview 样式，默认 `true` |
| `vscodeUiStylePreset.webview.removeCSP` | 是否移除 webview 的 CSP 限制，默认 `true` |
| `vscodeUiStylePreset.watch` | 修改设置后是否提示应用新样式，默认 `true` |

```jsonc
{
  "vscodeUiStylePreset.sidebarStyle": "jetbrains",
  "vscodeUiStylePreset.font.monospace": "'PingFang SC', 'PingFang' ,'Microsoft YaHei'",
  "vscodeUiStylePreset.font.sansSerif": "'PingFang SC', 'PingFang' ,'Microsoft YaHei'"
}
```

## 应用样式

修改设置后**不会自动改写** VS Code 的文件，而是弹出提示：

- **应用并重启**：写入新样式，并完全退出后重启 VS Code。
- **暂不**：保持当前样式不动，同一份设置不再重复提示；想应用时执行下面的「应用当前预设」命令。

只有一种情况会自动写入：当前设置是之前已经应用过的（例如 VS Code 更新后补丁丢失），这时启动时会静默恢复。

## 命令

修改样式后需要**完全退出并重启 VS Code** 才生效（只重载窗口不够）。命令面板里有两个命令：

- `VSCode UI Style Preset: 应用当前预设并重新加载窗口`（`vscodeUiStylePreset.apply`）：立即写入当前设置对应的样式，提示框里可以选「退出并重启」。
- `VSCode UI Style Preset: 移除预设（还原为未注入状态）并重新加载窗口`（`vscodeUiStylePreset.rollback`）：把所有被修改的文件还原成原始内容。

## 从旧版本升级

旧版本的扩展 ID 是 `imqi1.ui-style-preset`，设置项前缀是 `uiStylePreset.*`。新版本是不同的扩展 ID，不会自动升级：

1. 在旧版本里执行一次「移除预设」并重启，把 VS Code 的文件还原。
2. 卸载旧版本，安装新版本。
3. 新版本首次启动时会把 `uiStylePreset.*` 的设置迁移到 `vscodeUiStylePreset.*`（新前缀下已有设置的项不覆盖）。

状态目录（备份等）仍是 `~/.vscode-ui-style-preset/`，无需改动。

## 卸载与还原

- 卸载前先执行上面的 rollback 命令。用命令行 `code --uninstall-extension` 卸载时不会自动还原。
- VS Code 更新或重装后补丁会消失，下次打开窗口时扩展会自动重新应用。

## 许可

MIT。思路参考 [subframe7536/vscode-custom-ui-style](https://github.com/subframe7536/vscode-custom-ui-style)（MIT）。

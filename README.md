# UI Style Preset（侧边栏风格预设）

用一条设置项切换侧边栏风格：`vscode` = VS Code 原生，`jetbrains` = 仿 JetBrains IDE 的竖向侧边栏（右侧栏竖排、收起为窄轨）。全部样式都是本地 CSS，放在 `presets/jetbrains-sidebar.css`。

> **注意**：本扩展会直接修改 VS Code 安装目录里的文件（workbench 的 CSS / JS 等）。修改前原始文件会自动备份到 `~/.vscode-ui-style-preset/backups/`，可用下面的 rollback 命令还原。不要与 `subframe7536.custom-ui-style` 同时启用，两者改的是同一批文件。

## 设置项

| 设置项 | 说明 |
| --- | --- |
| `uiStylePreset.sidebarStyle` | 侧边栏风格：`vscode` / `jetbrains` |
| `uiStylePreset.font.monospace` | 全局等宽字体（留空不修改） |
| `uiStylePreset.font.sansSerif` | 全局无衬线字体（留空不修改） |
| `uiStylePreset.webview.stylesheet` | 注入 webview（Markdown 预览等）的 CSS 对象 |
| `uiStylePreset.webview.enable` | 是否注入 webview 样式，默认 `true` |
| `uiStylePreset.webview.removeCSP` | 是否移除 webview 的 CSP 限制，默认 `true` |
| `uiStylePreset.watch` | 设置变更后自动应用，默认 `true` |

```jsonc
{
  "uiStylePreset.sidebarStyle": "jetbrains",
  "uiStylePreset.font.monospace": "'PingFang SC', 'PingFang' ,'Microsoft YaHei'",
  "uiStylePreset.font.sansSerif": "'PingFang SC', 'PingFang' ,'Microsoft YaHei'"
}
```

## 命令

修改设置后需要**完全退出并重启 VS Code** 才生效（只重载窗口不够）。命令面板里有两个命令：

- `UI Style Preset: 应用当前预设并重新加载窗口`（`uiStylePreset.apply`）：重新应用当前设置，提示框里可以选「退出并重启」。
- `UI Style Preset: 移除预设（还原为未注入状态）并重新加载窗口`（`uiStylePreset.rollback`）：把所有被修改的文件还原成原始内容。

## 卸载与还原

- 卸载前先执行上面的 rollback 命令。用命令行 `code --uninstall-extension` 卸载时不会自动还原。
- VS Code 更新或重装后补丁会消失，下次打开窗口时扩展会自动重新应用。

## 许可

MIT。思路参考 [subframe7536/vscode-custom-ui-style](https://github.com/subframe7536/vscode-custom-ui-style)（MIT）。

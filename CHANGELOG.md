# Changelog

## 0.1.3

- 不再修改 workbench 的 JS（避免 VS Code 1.151 「Your Code installation appears to be corrupt」警告），改通过 `workbench.html` 注入 DOM 层脚本实现交互：
  - 点击右侧栏当前激活的 tab 可收起右侧栏（镜像左侧栏的 toggle 行为）。
  - 右侧栏收起后显示三点拉杆；点击或拖动三点拉杆可展开右侧栏。
- 去掉右侧栏图标聚焦 / 按压时的蓝色描边、下边框与文字变色（与左侧栏一致）。
- 把右侧栏尺寸抽成 CSS 变量（`--ui-aux-*`），改一处即可全局生效。
- 新增 `npm run dev`：一键构建并启动应用本扩展的隔离调试实例。

## 0.1.2

- 修改设置后的提示框改为两个按钮：「确定」（不做任何事）和「重启」（执行 Reload Window 重载窗口）。

## 0.1.1

- 右侧边栏收起为窄轨时显示可拖动的三点拉杆：打补丁让辅助栏在隐藏时 snap 为 true、并让外层 SplitView 的边界 sash 在隐藏 snap 视图旁可进入 maximum 状态（之前 pure CSS 做不到的部分）。
- 修改 uiStylePreset.* 设置后不再自动重启，改为弹提示建议重启 VS Code 生效。

## 0.1.0

- 初始版本：仿 `custom-ui-style` 的本地 UI 风格预设扩展。
- `uiStylePreset.sidebarStyle` 一条设置切换侧边栏风格：`vscode`（原生）/ `jetbrains`（仿 JetBrains IDE 竖向侧边栏）。
- 内置 `presets/jetbrains-sidebar.css`，囊括原来写在 `custom-ui-style.stylesheet` 里的全部本地 CSS（88 条规则）。
- 字体：`uiStylePreset.font.monospace`、`uiStylePreset.font.sansSerif`。
- Webview 样式：`uiStylePreset.webview.stylesheet`、`uiStylePreset.webview.enable`、`uiStylePreset.webview.removeCSP`。
- 命令：`UI Style Preset: 应用当前预设并重新加载窗口`、`UI Style Preset: 移除预设（还原为未注入状态）并重新加载窗口`。
- 修改 VS Code 安装目录文件（`workbench.desktop.main.css`、`workbench.desktop.main.js`、`sessions.desktop.main.*`、webview `index.html`、`product.json` checksums）前自动备份到 `~/.vscode-ui-style-preset/backups/<安装目录哈希>/`，按安装目录隔离，VS Code 更新后自动重抓基线。

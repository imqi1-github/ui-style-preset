# Changelog

## 0.2.2

- 修复：右侧边栏收起为窄轨时没有边框（上一版改成了透明边框）。现在与左侧活动栏使用同一组边框颜色变量（`--vscode-modernActivityBar-border` → `--vscode-surface-border` → `--vscode-widget-border`）。
- 修复：缩小右侧边栏面板宽度时，竖向排列的图标会被收进溢出菜单。JetBrains 布局下右侧栏的图标条改为按高度计算容量，只有 vscode 布局才按宽度收起。

## 0.2.1

- 修复：右侧边栏图标轨与左侧活动栏宽度不一致（左侧外宽 36px / 内容区 34px，右侧只有约 33px / 内容区 30px）。右侧图标轨改为与左侧一致的 36px 外宽、34px 内容区；图标项宽度不再压成 0，悬停背景改为居中显示；激活指示条贴到右侧边框内侧。
- 修复：右侧边栏收起为窄轨时外围有一圈白色描边（`#d8d8d8`）。去掉白边，改为 1px 透明边框保持尺寸不变。

## 0.2.0

- 扩展改名：扩展 ID 从 `imqi1.ui-style-preset` 改为 `imqi1.vscode-ui-style-preset`，命令、输出面板和提示文案统一加上 `VSCode` 前缀。新 ID 不会自动升级，升级步骤见 README。
- 设置项前缀从 `uiStylePreset.*` 改为 `vscodeUiStylePreset.*`。首次启动时自动迁移：先删除旧前缀的设置，再把它们的值写到新前缀下（新前缀已有设置的项不覆盖）。
- 修改设置后不再自动改写 VS Code 安装目录里的文件，改为弹出提示：「应用并重启」写入新样式并重启 VS Code，「暂不」保持当前样式且同一份设置不再重复提示。
- 启动时只有当前设置是之前应用过的（例如 VS Code 更新后补丁丢失）才会自动写入，其余情况只提示。
- 注入到 VS Code 文件里的标记（`/* UI Style Preset Start */` 等）保持不变，已有的样式仍可正常识别和回滚。

## 0.1.6

- 修复：终端右侧滚动条点击穿透（点轨道、拖滑块都没反应，滚轮正常）。原因是 `.monaco-workbench .xterm-screen` 的 `width: 100% !important` 让屏幕元素铺满，盖住了滚动条所在的窄条（它的 z-index 31 高于滚动条的 11），点击都落到了终端文本上；已去掉这条声明。
- README 精简：只保留设置项、命令、卸载还原和许可。

## 0.1.5

- 修复：右侧栏关闭时切换左侧栏（打开 / 关闭），编辑器右侧会多出一大块空白且内容溢出。原因是左侧栏视图的 `setVisible` 也会触发 `_uispSync`，把 `uisp-phantom` 类误删，导致 CSS 回退规则额外给编辑器加了 40px 右边距；现在只允许右侧栏自己的视图修改这个类。

## 0.1.4

- 恢复右侧栏交互的 JS patch（`workbench.desktop.main.js`）：收起后显示图标、三点拉杆、拖拽展开、点击当前激活 tab 收起右侧栏。
- 修复「重启」机制：从 `reloadWindow` 改为「完全退出并重启」，避免 VS Code 1.151 因主进程缓存的校验和过期而在 reloadWindow 时误报「Your Code installation appears to be corrupt」。
- 扩展激活改为 `*` 立即激活，右侧栏改为直接写 `workbench.secondarySideBar.defaultVisibility=visible` 并用 `focusAuxiliaryBar` 打开，启动时展开明显更快。
- 收起态「骨架屏」：在侧栏自动展开之前，于窄轨图标位置显示浅色圆角矩形占位块（带呼吸动画，逐个错开相位）；数量跟随当前工作区右侧栏的 tab 数；点击占位块或三点拉杆即可展开侧栏。
- 修复编辑器 / 终端在右侧栏收起时的横向溢出：JS patch 让隐藏的右侧栏在 SplitView 尺寸核算里保留窄轨宽度（读 `--ui-aux-rail-total`），引擎按窄轨排版；patch 未命中时退回旧的 CSS 硬缩方案。
- 收起态窄轨紧贴编辑器右侧浮动间距（`--ui-aux-rail-gap: 0`），三点拉杆落在编辑器右缘与窄轨之间；窄轨边框颜色与展开态一致。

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

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const START = '/* UI Style Preset Start */';
const END = '/* UI Style Preset End */';
const FONTS_START = '/* UI Style Preset Fonts Start */';
const FONTS_END = '/* UI Style Preset Fonts End */';
const CARET_START = '/* Custom UI Style Start */';
const CARET_END = '/* Custom UI Style End */';
const EMPTY_PRESET = 'vscode';
const PRESET_FILES = {
	jetbrains: 'jetbrains-sidebar.css',
};
const HELPERS = ['jetbrains-vertical', 'jetbrains-sidebar', 'jetbrains-ide'];

// Default font strings VS Code embeds in its renderer / webview / style files.
const DEFAULT_MONO_FONTS = {
	win: "Consolas, 'Courier New'",
	mac: "Menlo, Monaco, 'Courier New'",
	linux: "'Droid Sans Mono', 'monospace'",
};
const DEFAULT_SANS_FONTS = {
	win: '"Segoe WPC", "Segoe UI"',
	mac: '-apple-system, BlinkMacSystemFont',
	linux: 'system-ui, "Ubuntu", "Droid Sans"',
};
const NOTEBOOK_MONO_FONT =
	'"SF Mono", Monaco, Menlo, Consolas, "Ubuntu Mono", "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace';

const WEBVIEW_DEFAULT_MONO_SELECTORS = ['.font-mono', 'code', 'pre', '.mono', '.monospace', 'kbd'];
const WEBVIEW_DEFAULT_SANS_SELECTORS = ['.font-sans', '.github-markdown-body'];
const WEBVIEW_ENTRY = 'blockquote {';

// --- 下面四段是右侧栏交互的 JS patch（直接改 workbench.desktop.main.js）。---
// 它们会触发 VS Code 1.151 的完整性校验，但该校验用的是「主进程启动时缓存的
// checksum」，只要 patch 后做一次「完全退出并重启 VS Code」（而不是 Reload Window），
// 主进程会重新读取我们已同步的 product.json checksum，就不会再弹「corrupted」警告。
//
// Auxiliary (right) sidebar snap getter in VS Code's PaneCompositePart.
// When the secondary side bar is hidden it returns false, which disables the
// editor|aux sash; forcing it true lets the sash go to its 'maximum' state so
// the drag grip (three dots) is shown and dragging can bring the bar back.
const AUX_SNAP_ORIGINAL =
	'get snap(){return this.layoutService.isVisible(this.partId)||!!this.paneCompositeBar.value?.getVisiblePaneCompositeIds().length}';
const AUX_SNAP_PATCHED =
	'get snap(){return this.partId==="workbench.parts.auxiliarybar"||this.layoutService.isVisible(this.partId)||!!this.paneCompositeBar.value?.getVisiblePaneCompositeIds().length}';
const AUX_SNAP_ENABLE = 'workbench.parts.auxiliarybar"||';
// SplitView.updateSashEnablement: when the view right after a sash is a hidden
// snap view (collapsed auxiliary bar), let the sash enter 'maximum' state so
// the drag grip is shown and the bar can be dragged back out.
const SASH_ENABLE_ORIGINAL =
	'I&&t[l]&&(c<this._contentSize||this.endSnappingEnabled)?u.state=2:u.state=0';
const SASH_ENABLE_PATCHED =
	'I&&t[l]&&(c<this._contentSize||this.endSnappingEnabled||(this.viewItems[l+1].snap&&!this.viewItems[l+1].visible))?u.state=2:u.state=0';
// PaneCompositePart.shouldBeHidden: a `hideIfEmpty` view container only shows its
// icon while it has visible views, so a collapsed (empty) auxiliary bar shows no
// icons at all. For the auxiliary bar, keep those icons visible even when empty
// so the collapsed rail still shows its view container icons.
const SHOW_ICONS_ORIGINAL =
	'if(i.hideIfEmpty){if(this.viewService.isViewContainerActive(n))return!1}';
const SHOW_ICONS_PATCHED =
	'if(i.hideIfEmpty){if(this.viewService.isViewContainerActive(n)||this.part==="workbench.parts.auxiliarybar")return!1}';
// CompositeBar activity action click (GDe.run): the primary activity bar has a
// special case that, when the sidebar is open and its active tab is clicked again,
// hides the sidebar. Mirror that toggle behaviour for the auxiliary bar.
const ICON_CLICK_TOGGLE_ORIGINAL =
	'if(this.part==="workbench.parts.activitybar"){';
const ICON_CLICK_TOGGLE_PATCHED =
	'if(this.part==="workbench.parts.auxiliarybar"){let n=this.layoutService.isVisible("workbench.parts.auxiliarybar"),r=this.paneCompositePart.getActivePaneComposite();if(n&&r?.getId()===this.compositeBarActionItem.id){this.layoutService.setPartHidden(!0,"workbench.parts.auxiliarybar");return}}if(this.part==="workbench.parts.activitybar"){';

// updateCompositeBarItemsFromStorage：扩展注册完成后，图标可见性改用持久化的 `n.visible`
// 而不是 shouldBeHidden，导致 SHOW_ICONS 的 patch 对收起态不起作用。这里强制 auxiliarybar
// 始终走 shouldBeHidden（配合上面的 SHOW_ICONS patch，收起态也会显示图标）。
const VISIBLE_FORCE_ORIGINAL =
	'visible:this.hasExtensionsRegistered?n.visible&&!!this.getViewContainer(n.id):!this.shouldBeHidden(n.id,n)';
const VISIBLE_FORCE_PATCHED =
	'visible:this.part==="workbench.parts.auxiliarybar"?!this.shouldBeHidden(n.id,n):this.hasExtensionsRegistered?n.visible&&!!this.getViewContainer(n.id):!this.shouldBeHidden(n.id,n)';

// updateCompositeBarItemsFromStorage 开头有一个 early-return：当 pinned 值没变时直接 return，
// 导致上面的 VISIBLE_FORCE patch 根本不会执行、图标在启动时不渲染。这里把 early-return 关掉，
// 让每次都能重新计算 visible 并渲染图标（配合 VISIBLE_FORCE + SHOW_ICONS，收起态也能显示）。
const EARLY_RETURN_ORIGINAL =
	'if(this.pinnedViewContainersValue===this.getStoredPinnedViewContainersValue())return;';
const EARLY_RETURN_PATCHED = 'if(!1)return;';

// PaneCompositeBar 计算图标是否溢出时按「宽度」判断。JetBrains 预设下右侧栏的图标通过 CSS
// 竖向排列，缩小右侧栏面板宽度不应把竖着的图标收进溢出菜单（仅 vscode 布局需要按宽度收起）。
// 给辅助栏的 composite bar 打上 verticalAux 标记，让它改用高度作为容量、按高度测量图标项。
// 条件：确实是右侧栏（part），且图标条在标题栏竖向区域（getCompositeBarPosition()===1）。
// paneCompositePart 是 PaneCompositePart，其子类 AuxiliaryBarPart 实现了 getCompositeBarPosition()。
const AUX_VERTICAL_OPTIONS_ORIGINAL =
	'{icon:this.options.icon,compact:this.options.compact,orientation:this.options.orientation,activityHoverOptions:';
const AUX_VERTICAL_OPTIONS_PATCHED =
	'{icon:this.options.icon,compact:this.options.compact,orientation:this.options.orientation,verticalAux:this.part==="workbench.parts.auxiliarybar"&&this.paneCompositePart.getCompositeBarPosition()===1,activityHoverOptions:';
const AUX_VERTICAL_CAPACITY_ORIGINAL =
	'c=this.options.orientation===1?this.dimension.height:this.dimension.width;';
const AUX_VERTICAL_CAPACITY_PATCHED =
	'c=this.options.verticalAux||this.options.orientation===1?this.dimension.height:this.dimension.width;';
const AUX_VERTICAL_SIZE_ORIGINAL =
	'this.options.orientation===1?i.getHeight(n+a):i.getWidth(n+a)';
const AUX_VERTICAL_SIZE_PATCHED =
	'this.options.verticalAux||this.options.orientation===1?i.getHeight(n+a):i.getWidth(n+a)';
const AUX_VERTICAL_PATCHES = [
	[AUX_VERTICAL_OPTIONS_ORIGINAL, AUX_VERTICAL_OPTIONS_PATCHED],
	[AUX_VERTICAL_CAPACITY_ORIGINAL, AUX_VERTICAL_CAPACITY_PATCHED],
	[AUX_VERTICAL_SIZE_ORIGINAL, AUX_VERTICAL_SIZE_PATCHED],
];

// --- 收起态「占位窄轨」patch（SplitView 的 ViewItem）---
// 右侧栏隐藏（noauxiliarybar）时，VS Code 把它的视图宽度算成 0，编辑器按整窗宽度排版；
// 而 CSS 又在右侧叠了一条窄轨，导致编辑器 / 终端内容比可见区域宽一截（被裁掉）。
// 这里让「隐藏的辅助栏视图」在 SplitView 的尺寸核算里保留一个窄轨宽度
// （读取 CSS 变量 --ui-aux-rail-total，紧凑模式读 --ui-aux-compact-width），
// 引擎就会把中间区域排版成「整窗宽度 - 窄轨」，从根上消除溢出。
// 同时给 .monaco-workbench 加 uisp-phantom 类，CSS 据此停用「用 !important 硬缩编辑器」的旧规则。
// 五个锚点必须同时命中（且各只出现一次）才会打 patch，缺一个就整体跳过，避免出现半截 patch。
const RAIL_CTOR_ORIGINAL = '(this._size=0,this._cachedVisibleSize=t.cachedVisibleSize)';
const RAIL_CTOR_PATCHED = '(this._cachedVisibleSize=t.cachedVisibleSize,this._size=this._uispRail())';
const RAIL_SET_VISIBLE_ORIGINAL =
	'(this._cachedVisibleSize=typeof e=="number"?e:this.size,this.size=0),this.container.classList.toggle("visible",o);try{this.view.setVisible?.(o)}catch(t){console.error("Splitview: Failed to set visible view"),console.error(t)}}}';
const RAIL_SET_VISIBLE_PATCHED =
	'(this._cachedVisibleSize=typeof e=="number"?e:this.size,this.size=this._uispRail()),this.container.classList.toggle("visible",o);try{this.view.setVisible?.(o)}catch(t){console.error("Splitview: Failed to set visible view"),console.error(t)}this._uispSync()}}';
const RAIL_MIN_ORIGINAL = 'get minimumSize(){return this.visible?this.view.minimumSize:0}';
const RAIL_MIN_PATCHED = 'get minimumSize(){return this.visible?this.view.minimumSize:this._uispRail()}';
const RAIL_MAX_ORIGINAL = 'get maximumSize(){return this.visible?this.view.maximumSize:0}';
const RAIL_MAX_PATCHED = 'get maximumSize(){return this.visible?this.view.maximumSize:this._uispRail()}';
const RAIL_METHODS_ANCHOR = 'get viewMaximumSize(){return this.view.maximumSize}get priority(){return this.view.priority}';
// 注入到 ViewItem 上的三个方法：
//   _uispIsAux  —— 这个视图是不是右侧栏（.part.auxiliarybar）
//   _uispRail   —— 隐藏态下应保留的窄轨宽度（0 表示不占位）；用探针元素解析 CSS 变量，
//                  隐藏态下 min/max 都返回它，SplitView 的 clamp 就不会把占位宽度抹掉
//   _uispSync   —— 按当前是否占位，同步 workbench 上的 uisp-phantom 类
const RAIL_METHODS =
	'_uispIsAux(){if(this._uispAux===void 0){var v=this.view;this._uispAux=!!(v&&v.element&&v.element.classList&&v.element.classList.contains("auxiliarybar"))}return this._uispAux}' +
	'_uispRail(){if(!this._uispIsAux()||typeof this._cachedVisibleSize>"u")return 0;try{var c=this.container,d=c&&c.ownerDocument;if(!d)return 0;var wb=d.querySelector(".monaco-workbench");if(!wb||!wb.classList.contains("floating-panels"))return 0;var cs=d.defaultView.getComputedStyle(wb),compact=wb.classList.contains("modern-ui-compact"),prop=compact?"--ui-aux-compact-width":"--ui-aux-rail-total",key=prop+"|"+cs.getPropertyValue(prop)+"|"+cs.getPropertyValue("--ui-aux-rail-width")+"|"+cs.getPropertyValue("--ui-aux-rail-gap")+"|"+cs.getPropertyValue("--ui-aux-rail-margin");if(this._uispKey!==key){var p=d.createElement("div");p.style.cssText="position:absolute;visibility:hidden;pointer-events:none;height:0;width:var("+prop+")";wb.appendChild(p);var w=p.getBoundingClientRect().width;p.remove();this._uispW=w>0?Math.round(w):0;this._uispKey=key;if(this._uispW>0&&!wb.classList.contains("uisp-phantom"))wb.classList.add("uisp-phantom")}return this._uispW}catch(e){return 0}}' +
	// 只有右侧栏自己的 ViewItem 才能改 uisp-phantom 类：别的视图（比如左侧栏）显示状态变化时也会走到
	// setVisible -> _uispSync，它们的 _uispRail() 恒为 0，不早退就会把类误删掉。
	'_uispSync(){try{if(!this._uispIsAux())return;var d=this.container&&this.container.ownerDocument,wb=d&&d.querySelector(".monaco-workbench");if(!wb)return;var on=this._uispRail()>0;if(on!==wb.classList.contains("uisp-phantom"))wb.classList.toggle("uisp-phantom",on)}catch(e){}}';
const RAIL_PATCHES = [
	[RAIL_METHODS_ANCHOR, RAIL_METHODS_ANCHOR + RAIL_METHODS],
	[RAIL_CTOR_ORIGINAL, RAIL_CTOR_PATCHED],
	[RAIL_SET_VISIBLE_ORIGINAL, RAIL_SET_VISIBLE_PATCHED],
	[RAIL_MIN_ORIGINAL, RAIL_MIN_PATCHED],
	[RAIL_MAX_ORIGINAL, RAIL_MAX_PATCHED],
];

function countOccurrences(haystack, needle) {
	return String(haystack).split(needle).length - 1;
}

// DOM 层注入脚本：通过 workbench.html 的 <script src="./external.js"> 加载到全局作用域。
// 收起态在图标位置显示「骨架屏」（占位圆点），数量由扩展写入的 ICON_COUNT 决定；
// 点击占位圆点或三点拉杆都会展开侧栏（点击标题栏的原生「切换辅助边栏」按钮）。
const EXTERNAL_JS_SOURCE = `// UI Style Preset - 骨架屏：收起时显示占位圆点（DOM 注入）
(function () {
	'use strict';
	var ICON_COUNT = __ICON_COUNT__;

	function getAux() { return document.querySelector('.part.auxiliarybar'); }
	function isCollapsed() {
		var wb = document.querySelector('.monaco-workbench');
		return !!(wb && wb.classList.contains('noauxiliarybar'));
	}
	// 右侧栏视图所在的 SplitView 里，离它左边缘最近的那根竖向 sash（编辑器 | 右侧栏）。
	function getSash() {
		var view = document.querySelector('.split-view-view:has(> .part.auxiliarybar)');
		if (!view || !view.parentElement) return null;
		var sp = view.parentElement.parentElement && view.parentElement.parentElement.parentElement;
		if (!sp) return null;
		var target = view.getBoundingClientRect().left;
		var sashes = sp.querySelectorAll(':scope > .sash-container > .monaco-sash.vertical');
		var best = null;
		var bestDist = Infinity;
		for (var i = 0; i < sashes.length; i++) {
			var r = sashes[i].getBoundingClientRect();
			var d = Math.abs((r.left + r.width / 2) - target);
			if (d < bestDist) { bestDist = d; best = sashes[i]; }
		}
		return best;
	}
	// 标题栏右侧的「切换辅助边栏」按钮（用 codicon 类名定位，不依赖界面语言）。
	function getToggleButton() {
		return document.querySelector('.part.titlebar .action-label[class*="codicon-auxiliarybar-right"]')
			|| document.getElementById('workbench.action.toggleAuxiliaryBar');
	}

	function removeSkeleton() {
		var items = document.querySelectorAll('.part.auxiliarybar .uisp-skeleton');
		for (var i = 0; i < items.length; i++) items[i].remove();
	}

	function renderSkeleton() {
		if (!ICON_COUNT || ICON_COUNT <= 0) return;
		var aux = getAux();
		if (!aux) return;
		var ul = aux.querySelector('.composite-bar .monaco-action-bar .actions-container');
		if (!ul) return;
		// 已有真实图标（原生渲染出来）则不再注入骨架。
		if (ul.querySelector(':scope > .action-item:not(.uisp-skeleton)')) return;
		// 已有骨架则跳过，避免重复追加。
		if (ul.querySelector(':scope > .uisp-skeleton')) return;
		for (var i = 0; i < ICON_COUNT; i++) {
			var li = document.createElement('li');
			// 带 icon 类：和原生图标项结构一致（否则 VS Code 会用 !important 清掉 .action-label 的背景）。
			li.className = 'action-item icon uisp-skeleton';
			li.setAttribute('role', 'tab');
			li.style.cursor = 'pointer';
			var a = document.createElement('a');
			a.className = 'action-label uisp-skeleton-dot';
			li.appendChild(a);
			li.addEventListener('click', expandAux);
			ul.appendChild(li);
		}
	}

	function fire(type, target, x, y) {
		var ev;
		try {
			ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: (type === 'mouseup' ? 0 : 1), view: window });
		} catch (e) {
			ev = document.createEvent('MouseEvents');
			ev.initMouseEvent(type, true, true, window, 0, 0, 0, x, y, false, false, false, false, 0, null);
		}
		target.dispatchEvent(ev);
	}

	// 展开侧栏：点击标题栏的原生切换按钮（窄轨已在引擎里占位时，拖动拉杆不会展开）。
	// 找不到按钮时退回「模拟向左拖动三点拉杆」。
	function expandAux() {
		if (!isCollapsed()) return;
		var btn = getToggleButton();
		if (btn) { btn.click(); return; }
		var sash = getSash();
		if (!sash) return;
		var r = sash.getBoundingClientRect();
		var x = r.left + r.width / 2;
		var y = r.top + r.height / 2;
		fire('mousedown', sash, x, y);
		fire('mousemove', window, x - 240, y);
		fire('mouseup', window, x - 240, y);
	}

	// 收起态下点击三点拉杆也展开侧栏。
	function bindSash() {
		var sash = getSash();
		if (!sash || sash.__uispBound) return;
		sash.__uispBound = true;
		sash.addEventListener('click', function () { if (isCollapsed()) expandAux(); });
	}

	function tick() {
		if (!isCollapsed()) {
			removeSkeleton();
			return;
		}
		renderSkeleton();
		bindSash();
	}

	tick();
	setInterval(tick, 150);
})();
`;

const HTML_SCRIPT_START = '<!-- UI Style Preset Script Start -->';
const HTML_SCRIPT_END = '<!-- UI Style Preset Script End -->';
const HTML_SCRIPT_BLOCK_RE = /<!-- UI Style Preset Script Start -->[\s\S]*?<!-- UI Style Preset Script End -->\r?\n?/g;
// custom-ui-style 留下的注入块：迁移到本扩展时一并清理。
const EXTERNAL_STYLE_BLOCK_RE = /<!-- External Style Start -->[\s\S]*?<!-- External Style End -->\r?\n?/g;
const EXTERNAL_SCRIPT_BLOCK_RE = /<!-- External Script Start -->[\s\S]*?<!-- External Script End -->\r?\n?/g;

// external.js 第一行注释里的标识，用于识别「这个文件是我们注入的」（避免重复备份自身内容）。
const EXTERNAL_JS_MARKER = 'UI Style Preset - 骨架屏';

function isOwnExternalJs(content) {
	return typeof content === 'string' && content.includes(EXTERNAL_JS_MARKER);
}

// external.js 里骨架屏占位数量那一行；扩展在窗口激活时按「当前工作区」的 tab 数静默改写它。
const EXTERNAL_JS_ICON_COUNT_RE = /var ICON_COUNT = \d+;/;
function setExternalIconCount(content, count) {
	return String(content).replace(EXTERNAL_JS_ICON_COUNT_RE, `var ICON_COUNT = ${Math.max(0, count | 0)};`);
}

const BLOCK_RE = /\/\* UI Style Preset Start \*\/\r?\n[\s\S]*?\r?\n\/\* UI Style Preset End \*\/(?:\r?\n)?/g;
const FONTS_BLOCK_RE = /\/\* UI Style Preset Fonts Start \*\/\r?\n[\s\S]*?\r?\n\/\* UI Style Preset Fonts End \*\/(?:\r?\n)?/g;
const CARET_BLOCK_RE = /\/\* Custom UI Style Start \*\/[\s\S]*?\/\* Custom UI Style End \*\//g;

function sha256Checksum(buffer) {
	return crypto.createHash('sha256').update(buffer).digest('base64').replace(/=+$/, '');
}

function escapeQuote(str) {
	return String(str).replaceAll("'", "\\'").replaceAll('"', '\\"');
}

// 配置指纹：只取会写进安装目录文件的部分（不含骨架屏占位数量）。
function configKey(options) {
	const { iconCount, ...rest } = options;
	return crypto.createHash('sha256').update(JSON.stringify(rest)).digest('hex');
}

/**
 * Accept the canonical enum values and a few friendly aliases.
 * Returns 'vscode' (native / no preset CSS) or 'jetbrains'.
 */
function normalizePreset(value) {
	if (typeof value !== 'string') return EMPTY_PRESET;
	const v = value.trim().toLowerCase();
	if (v === 'jetbrains' || HELPERS.includes(v) || v.includes('jetbrains') || v.includes('仿')) {
		return 'jetbrains';
	}
	if (v === 'vscode' || v === 'native' || v === 'vscode-native' || v.includes('原生')) {
		return EMPTY_PRESET;
	}
	return EMPTY_PRESET;
}

function hasBlock(content) {
	return content.includes(START) && content.includes(END);
}

function stripBlock(content) {
	return String(content).replace(BLOCK_RE, '');
}

function stripFontsBlock(content) {
	return String(content).replace(FONTS_BLOCK_RE, '');
}

function stripCaretBlocks(content) {
	return String(content).replace(CARET_BLOCK_RE, '');
}

function stripHtmlInjection(content) {
	let out = String(content);
	out = out.replace(HTML_SCRIPT_BLOCK_RE, '');
	out = out.replace(EXTERNAL_STYLE_BLOCK_RE, '');
	out = out.replace(EXTERNAL_SCRIPT_BLOCK_RE, '');
	return out;
}

function composeWorkbenchHtml(baseline, options) {
	let out = stripHtmlInjection(baseline);
	if (options.injectScript) {
		out = out.replace(
			/<\/html>/,
			`${HTML_SCRIPT_START}\n\t\t<script src="./external.js"></script>\n\t\t${HTML_SCRIPT_END}\n</html>`,
		);
	}
	return out;
}

function readPresetCss(presetDir, preset) {
	const key = normalizePreset(preset);
	if (key === EMPTY_PRESET) return '';
	const file = path.join(presetDir, PRESET_FILES[key]);
	const css = fs.readFileSync(file, 'utf8');
	return css.replace(/\r\n/g, '\n').trim();
}

function generateFontCSS(mono, sans) {
	let out = '';
	if (mono) {
		out += `
body {
  --cus-mono: ${mono}, ${NOTEBOOK_MONO_FONT};
  --cus-monospace-font: var(--cus-mono);
}
span.monaco-keybinding-key,
.setting-list-row,
kbd {
  font-family: var(--cus-mono) !important;
}
.windows,
.mac,
.linux {
  --monaco-monospace-font: var(--cus-mono) !important;
}
`;
	}
	if (sans) {
		out += `
body {
  --cus-sans: ${sans};
  --cus-sans-font: var(--cus-sans);
  --vscode-font-family: var(--cus-sans);
}
.windows {
  font-family: var(--cus-sans), ${DEFAULT_SANS_FONTS.win} !important;
}
.mac {
  font-family: var(--cus-sans), ${DEFAULT_SANS_FONTS.mac} !important;
}
.linux {
  font-family: var(--cus-sans), ${DEFAULT_SANS_FONTS.linux} !important;
}
`;
	}
	return out;
}

function composeWorkbenchCss(baseline, options) {
	const fontsCss = generateFontCSS(options.mono, options.sans).trim();
	const presetCss = String(options.presetCss || '').trim();
	let out = stripFontsBlock(stripBlock(stripCaretBlocks(String(baseline))));
	// Keep the original trailing-newline shape of VS Code's CSS files.
	if (out.endsWith('\n')) out = out.slice(0, -1);
	if (fontsCss) {
		out += `\n${FONTS_START}\n${fontsCss}\n${FONTS_END}`;
	}
	if (presetCss) {
		out += `\n${START}\n${presetCss}\n${END}`;
	}
	out += '\n';
	return out;
}

function generateStyleFromObject(obj) {
	function gen(value, styles = '') {
		for (const [prop, item] of Object.entries(value)) {
			if (typeof item === 'string' || typeof item === 'number') {
				styles += `${prop}:${item};`;
			} else if (item && typeof item === 'object') {
				styles += `${prop}{${gen(item)}}`;
			}
		}
		return styles;
	}
	let out = '';
	for (const [selector, value] of Object.entries(obj || {})) {
		if (typeof value === 'string' || typeof value === 'number') {
			out += `${selector}{${value}}`;
		} else if (value && typeof value === 'object') {
			out += `${selector}{${gen(value)}}`;
		}
	}
	return out;
}

function generateWebviewCSS(options) {
	let out = '';
	const extraMono = options.webviewMonospaceSelector || [];
	const extraSans = options.webviewSansSerifSelector || [];
	if (options.mono) {
		const selectors = [...WEBVIEW_DEFAULT_MONO_SELECTORS, ...extraMono];
		out += `${selectors.join(',')}{font-family:${escapeQuote(options.mono)}!important}`;
	}
	if (options.sans) {
		const selectors = [...WEBVIEW_DEFAULT_SANS_SELECTORS, ...extraSans];
		out += `${selectors.join(',')}{font-family:${escapeQuote(options.sans)}!important}`;
	}
	if (options.webviewStylesheet && Object.keys(options.webviewStylesheet).length > 0) {
		out += generateStyleFromObject(options.webviewStylesheet);
	}
	return out;
}

function fixWebviewCSP(html, remove) {
	if (remove) {
		return html.replace('meta http-equiv="Content-Security-Policy"', 'meta http-equiv=""');
	}
	const match = html.match(/<script async=?"{0,2} type="module">([\s\S]*?)<\/script>/);
	if (!match) return html;
	const sha = crypto.createHash('sha256').update(match[1]).digest('base64');
	return html.replace(/'sha256-[^']*'/, `'sha256-${sha}'`);
}

function patchWebviewHtml(baseline, options) {
	if (options.webviewEnable === false) return baseline;
	const css = generateWebviewCSS(options);
	if (!css) return baseline;
	const html = baseline.replace(WEBVIEW_ENTRY, `${css}\n\n\t\t\t${WEBVIEW_ENTRY}`);
	return fixWebviewCSP(html, options.webviewRemoveCSP !== false);
}

function patchRendererScript(content, options) {
	let out = content;
	const mono = options.mono ? escapeQuote(options.mono) : '';
	const sans = options.sans ? escapeQuote(options.sans) : '';
	if (mono) {
		out = out
			.replaceAll(DEFAULT_MONO_FONTS.win, mono)
			.replaceAll(DEFAULT_MONO_FONTS.mac, mono)
			.replaceAll(DEFAULT_MONO_FONTS.linux, mono)
			.replaceAll(NOTEBOOK_MONO_FONT, mono);
	}
	if (sans) {
		out = out
			.replaceAll(DEFAULT_SANS_FONTS.win, sans)
			.replaceAll(DEFAULT_SANS_FONTS.mac, sans)
			.replaceAll(DEFAULT_SANS_FONTS.linux, sans);
	}
	// Normalize any earlier aux-snap / sash-enable / icon patches first (reversible).
	out = out.replaceAll(AUX_SNAP_PATCHED, AUX_SNAP_ORIGINAL);
	out = out.replaceAll(SASH_ENABLE_PATCHED, SASH_ENABLE_ORIGINAL);
	out = out.replaceAll(SHOW_ICONS_PATCHED, SHOW_ICONS_ORIGINAL);
	out = out.replaceAll(ICON_CLICK_TOGGLE_PATCHED, ICON_CLICK_TOGGLE_ORIGINAL);
	out = out.replaceAll(VISIBLE_FORCE_PATCHED, VISIBLE_FORCE_ORIGINAL);
	out = out.replaceAll(EARLY_RETURN_PATCHED, EARLY_RETURN_ORIGINAL);
	// 先还原注入的方法（它紧跟在 RAIL_METHODS_ANCHOR 后面），再还原其余四处。
	for (const [original, patched] of RAIL_PATCHES) out = out.replaceAll(patched, () => original);
	for (const [original, patched] of AUX_VERTICAL_PATCHES) out = out.replaceAll(patched, () => original);
	if (options.auxSnap) {
		out = out.replaceAll(AUX_SNAP_ORIGINAL, AUX_SNAP_PATCHED);
		out = out.replaceAll(SASH_ENABLE_ORIGINAL, SASH_ENABLE_PATCHED);
		out = out.replaceAll(SHOW_ICONS_ORIGINAL, SHOW_ICONS_PATCHED);
		out = out.replaceAll(ICON_CLICK_TOGGLE_ORIGINAL, ICON_CLICK_TOGGLE_PATCHED);
		out = out.replaceAll(VISIBLE_FORCE_ORIGINAL, VISIBLE_FORCE_PATCHED);
		out = out.replaceAll(EARLY_RETURN_ORIGINAL, EARLY_RETURN_PATCHED);
		// 占位窄轨：五个锚点必须同时命中且各只出现一次，否则整体跳过（VS Code 升级后
		// 压缩代码变了就退回到「CSS 叠轨 + 裁剪」的旧行为，而不是打出一个半截 patch）。
		if (RAIL_PATCHES.every(([original]) => countOccurrences(out, original) === 1)) {
			for (const [original, patched] of RAIL_PATCHES) out = out.replaceAll(original, () => patched);
		}
		// 竖向右侧栏：三个锚点必须同时命中且各只出现一次，否则整体跳过，避免半截 patch。
		if (AUX_VERTICAL_PATCHES.every(([original]) => countOccurrences(out, original) === 1)) {
			for (const [original, patched] of AUX_VERTICAL_PATCHES) out = out.replaceAll(original, () => patched);
		}
	}
	return out;
}

function resolvePaths(appRoot) {
	const outDir = path.join(appRoot, 'out');
	const workbenchDir = path.join(outDir, 'vs', 'workbench');
	const sessionsDir = path.join(outDir, 'vs', 'sessions');
	const codeWorkbenchDir = path.join(outDir, 'vs', 'code', 'electron-browser', 'workbench');
	const workbenchDesktopCss = path.join(workbenchDir, 'workbench.desktop.main.css');
	const workbenchWebCss = path.join(workbenchDir, 'workbench.web.main.css');
	return {
		appRoot,
		outDir,
		workbenchCss: fs.existsSync(workbenchDesktopCss) ? workbenchDesktopCss : workbenchWebCss,
		workbenchJs: path.join(workbenchDir, 'workbench.desktop.main.js'),
		sessionsCss: path.join(sessionsDir, 'sessions.desktop.main.css'),
		sessionsJs: path.join(sessionsDir, 'sessions.desktop.main.js'),
		webviewHtml: path.join(workbenchDir, 'contrib', 'webview', 'browser', 'pre', 'index.html'),
		workbenchHtml: path.join(codeWorkbenchDir, 'workbench.html'),
		externalJs: path.join(codeWorkbenchDir, 'external.js'),
		productJson: path.join(appRoot, 'product.json'),
	};
}

function readFileIfExists(file) {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch {
		return null;
	}
}

function writeFileAtomic(file, content) {
	const dir = path.dirname(file);
	fs.mkdirSync(dir, { recursive: true });
	const tmp = path.join(dir, `.${path.basename(file)}.ui-style-preset-${process.pid}.tmp`);
	fs.writeFileSync(tmp, content);
	try {
		fs.renameSync(tmp, file);
	} catch {
		try {
			fs.copyFileSync(tmp, file);
		} finally {
			fs.rmSync(tmp, { force: true });
		}
	}
}

function siblingCaretBackup(file) {
	const parsed = path.parse(file);
	return path.join(parsed.dir, `${parsed.name}.custom-ui-style${parsed.ext}`);
}

function productCaretBackup(productJson) {
	try {
		const product = JSON.parse(fs.readFileSync(productJson, 'utf8'));
		const version = product && product.version ? product.version : '';
		return path.join(path.dirname(productJson), `product.${version}.custom-ui-style.json`);
	} catch {
		return '';
	}
}

/**
 * Find the pristine baseline for a VS Code file before our extension (or the old
 * custom-ui-style extension) modified it.
 */
function findPristine(file, kind) {
	if (kind === 'product') {
		const candidate = productCaretBackup(file);
		if (candidate && fs.existsSync(candidate)) return fs.readFileSync(candidate, 'utf8');
	}
	const caret = siblingCaretBackup(file);
	if (fs.existsSync(caret)) return fs.readFileSync(caret, 'utf8');
	const current = readFileIfExists(file);
	if (current === null) return null;
	if (kind === 'workbenchCss' || kind === 'sessionsCss') {
		return stripBlock(stripCaretBlocks(current));
	}
	if (kind === 'workbenchHtml') {
		return stripHtmlInjection(current);
	}
	return current;
}

function updateProductChecksum(productPath, outDir, files) {
	if (!fs.existsSync(productPath)) return false;
	let product;
	try {
		product = JSON.parse(fs.readFileSync(productPath, 'utf8'));
	} catch {
		return false;
	}
	if (!product || !product.checksums) return false;
	let changed = false;
	for (const file of files) {
		if (!file || !fs.existsSync(file)) continue;
		const rel = path.relative(outDir, file).split(path.sep).join('/');
		if (!(rel in product.checksums)) continue;
		const sum = sha256Checksum(fs.readFileSync(file));
		if (product.checksums[rel] !== sum) {
			product.checksums[rel] = sum;
			changed = true;
		}
	}
	if (changed) writeFileAtomic(productPath, JSON.stringify(product, null, '\t'));
	return changed;
}

function createEngine({ appRoot, stateDir, presetDir }) {
	if (!appRoot) throw new Error('appRoot is required');
	const paths = resolvePaths(appRoot);
	// Key backups by install path: when VS Code updates it switches to a new
	// app directory, so old backups (from the previous version) are ignored and
	// fresh pristine baselines are captured from the new install.
	const appKey = crypto.createHash('sha1').update(String(appRoot)).digest('hex').slice(0, 12);
	const backupsDir = path.join(stateDir, 'backups', appKey);
	const targets = {
		workbenchCss: { file: paths.workbenchCss, kind: 'workbenchCss', backup: 'workbenchCss.orig' },
		workbenchJs: { file: paths.workbenchJs, kind: 'workbenchJs', backup: 'workbenchJs.orig' },
		sessionsCss: { file: paths.sessionsCss, kind: 'sessionsCss', backup: 'sessionsCss.orig' },
		sessionsJs: { file: paths.sessionsJs, kind: 'sessionsJs', backup: 'sessionsJs.orig' },
		webviewHtml: { file: paths.webviewHtml, kind: 'webviewHtml', backup: 'webviewHtml.orig' },
		workbenchHtml: { file: paths.workbenchHtml, kind: 'workbenchHtml', backup: 'workbenchHtml.orig' },
		// external.js 是本扩展新增的文件（原始安装中不存在），用 optional 标记。
		externalJs: { file: paths.externalJs, kind: 'externalJs', backup: 'externalJs.orig', optional: true },
	};

	function backupPath(target) {
		return path.join(backupsDir, target.backup);
	}

	function ensureBackup(target) {
		const dest = backupPath(target);
		if (fs.existsSync(dest)) return true;
		const pristine = findPristine(target.file, target.kind);
		if (pristine === null) return false;
		writeFileAtomic(dest, pristine);
		return true;
	}

	function readBackup(target) {
		const dest = backupPath(target);
		if (!fs.existsSync(dest)) ensureBackup(target);
		return fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
	}

	function readState() {
		try {
			return JSON.parse(fs.readFileSync(path.join(stateDir, 'state.json'), 'utf8'));
		} catch {
			return {};
		}
	}

	function writeState(patch) {
		const state = { ...readState(), appRoot, ...patch };
		writeFileAtomic(path.join(stateDir, 'state.json'), JSON.stringify(state, null, '\t'));
	}

	function buildContents(options) {
		const result = {};
		const injectScript = options.injectScript === true;
		// 仅当 workbench.html 存在（桌面版）时才注入 DOM 脚本。
		const canInjectHtml =
			fs.existsSync(targets.workbenchHtml.file) || fs.existsSync(backupPath(targets.workbenchHtml));
		for (const target of Object.values(targets)) {
			const key = target.kind;
			if (key === 'externalJs') {
				// 我们新增的文件：预设激活且是桌面版时才写，否则不产出（由 apply 负责删除）。
				if (injectScript && canInjectHtml) {
					result[key] = EXTERNAL_JS_SOURCE.replace('__ICON_COUNT__', String(options.iconCount || 0));
				}
				continue;
			}
			if (!fs.existsSync(target.file) && !fs.existsSync(backupPath(target))) continue;
			const baseline = readBackup(target);
			if (baseline === null) continue;
			if (key === 'workbenchCss') {
				result[key] = composeWorkbenchCss(baseline, {
					mono: options.font.monospace,
					sans: options.font.sansSerif,
					presetCss: options.presetCss,
				});
			} else if (key === 'sessionsCss') {
				result[key] = composeWorkbenchCss(baseline, {
					mono: options.font.monospace,
					sans: options.font.sansSerif,
					presetCss: '',
				});
			} else if (key === 'workbenchJs') {
				// 右侧栏交互（三点拉杆 / 拖拽 / toggle）通过改 workbench JS 实现。字体不在这里改。
				result[key] = patchRendererScript(baseline, { mono: '', sans: '', auxSnap: options.auxSnap });
			} else if (key === 'sessionsJs') {
				// sessions 页不涉及右侧栏，保持原始内容。
				result[key] = baseline;
			} else if (key === 'webviewHtml') {
				result[key] = patchWebviewHtml(baseline, {
					mono: options.font.monospace,
					sans: options.font.sansSerif,
					webviewStylesheet: options.webview.stylesheet,
					webviewEnable: options.webview.enable,
					webviewRemoveCSP: options.webview.removeCSP,
				});
			} else if (key === 'workbenchHtml') {
				result[key] = composeWorkbenchHtml(baseline, { injectScript: injectScript && canInjectHtml });
			}
		}
		return result;
	}

	// 按 config 算出每个目标文件应有的内容。不改动安装目录里的任何文件
	// （只会像 apply 一样把缺失的原始备份补到 stateDir）。
	function plan(config = {}) {
		const preset = normalizePreset(config.sidebarStyle);
		const options = {
			presetCss: readPresetCss(presetDir, preset),
			auxSnap: preset !== EMPTY_PRESET,
			injectScript: preset !== EMPTY_PRESET,
			iconCount: (config.iconCount | 0) || 0,
			font: {
				monospace: (config.font && config.font.monospace) || '',
				sansSerif: (config.font && config.font.sansSerif) || '',
				},
				webview: {
					stylesheet: (config.webview && config.webview.stylesheet) || {},
					enable: !config.webview || config.webview.enable !== false,
					removeCSP: !config.webview || config.webview.removeCSP !== false,
				},
			};
		// 这份配置的指纹（不含骨架屏占位数量）。state 里记下「用户确认应用过的配置」，
		// 扩展据此判断启动时是该静默恢复（VS Code 更新后补丁丢失），还是该等用户确认。
		const configHash = configKey(options);
		return { preset, options, configHash, contents: buildContents(options) };
	}

	// 比对「安装目录里的现状」和「按 config 应有的内容」，不写任何文件。
	// external.js 只差骨架屏占位数量（ICON_COUNT）时不算过期：那一行由扩展静默同步，
	// 不需要用户确认，也不需要重启。
	function check(config = {}) {
		const { options, contents, configHash } = plan(config);
		const staleFiles = [];
		let iconCountStale = false;
		for (const [key, content] of Object.entries(contents)) {
			const before = readFileIfExists(targets[key].file);
			if (before === content) continue;
			if (key === 'externalJs' && before !== null && setExternalIconCount(before, options.iconCount) === content) {
				iconCountStale = true;
				continue;
			}
			staleFiles.push(key);
		}
		const extJs = targets.externalJs;
		if (!(extJs.kind in contents) && fs.existsSync(extJs.file)) staleFiles.push(extJs.kind);
		return {
			upToDate: staleFiles.length === 0,
			staleFiles,
			iconCountStale,
			// 之前用完全相同的配置应用过（例如 VS Code 更新后补丁丢失）。
			previouslyApplied: readState().configHash === configHash,
			configHash,
		};
	}

	// 把一份配置记为「用户确认应用过」。只在磁盘内容已验证与它一致时调用。
	function markApplied(configHash) {
		if (!configHash || readState().configHash === configHash) return;
		writeState({ configHash, updatedAt: new Date().toISOString() });
	}

	function apply(config = {}) {
		const { options, contents, configHash, preset } = plan(config);

		// Make sure every existing target has a pristine baseline recorded before writing.
		for (const target of Object.values(targets)) {
			if (!fs.existsSync(target.file)) continue;
			// external.js 是我们新增的文件：若当前内容已是我们注入的，就不要再把它当
			// 「原始内容」备份，否则 rollback 会错误地还原出一个本不存在的文件。
			if (target.optional && isOwnExternalJs(readFileIfExists(target.file))) continue;
			ensureBackup(target);
		}

		const changedFiles = [];
		for (const [key, content] of Object.entries(contents)) {
			const target = targets[key];
			const before = readFileIfExists(target.file);
			if (before === content) continue;
			writeFileAtomic(target.file, content);
			changedFiles.push(key);
		}

		// 未激活预设时删除我们新增的 external.js（如果存在）。
		const extJs = targets.externalJs;
		if (!(extJs.kind in contents) && fs.existsSync(extJs.file)) {
			fs.rmSync(extJs.file);
			changedFiles.push(extJs.kind);
		}

		// Refresh product.json checksums for every patched target whose file exists.
		// VS Code 1.151 的完整性校验在主进程启动时读取这里的 checksum；改 JS 后必须
		// 同步，配合「完全退出并重启」才不会弹「corrupted」警告。
		const patchedFiles = Object.values(targets)
			.map((t) => t.file)
			.filter((f) => fs.existsSync(f));
		updateProductChecksum(paths.productJson, paths.outDir, patchedFiles);

		if (changedFiles.length > 0 || readState().configHash !== configHash) {
			writeState({ preset, applied: true, configHash, updatedAt: new Date().toISOString() });
		}
		return {
			changed: changedFiles.length > 0,
			changedFiles,
			preset,
			cssPath: paths.workbenchCss,
		};
	}

	function rollback() {
		const changedFiles = [];
		for (const [key, target] of Object.entries(targets)) {
			const dest = backupPath(target);
			if (target.optional) {
				// 我们新增的文件：有备份则还原，无备份（原始安装不存在）则删除。
				if (fs.existsSync(dest)) {
					const content = fs.readFileSync(dest, 'utf8');
					if (readFileIfExists(target.file) !== content) {
						writeFileAtomic(target.file, content);
						changedFiles.push(key);
					}
				} else if (fs.existsSync(target.file)) {
					fs.rmSync(target.file);
					changedFiles.push(key);
				}
				continue;
			}
			if (!fs.existsSync(dest)) continue;
			const content = fs.readFileSync(dest, 'utf8');
			const before = readFileIfExists(target.file);
			if (before === content) continue;
			writeFileAtomic(target.file, content);
			changedFiles.push(key);
		}
		const patchedFiles = Object.values(targets)
			.map((t) => t.file)
			.filter((f) => fs.existsSync(f));
		updateProductChecksum(paths.productJson, paths.outDir, patchedFiles);
		if (changedFiles.length > 0) {
			writeState({ preset: EMPTY_PRESET, applied: false, configHash: '', updatedAt: new Date().toISOString() });
		}
		return { changed: changedFiles.length > 0, changedFiles };
	}

	function status() {
		const css = readFileIfExists(paths.workbenchCss) || '';
		return {
			applied: hasBlock(css),
			preset: normalizePreset(readState().preset),
			cssPath: paths.workbenchCss,
			backups: fs.existsSync(backupsDir),
		};
	}

	return { paths, targets, apply, check, markApplied, rollback, status };
}

module.exports = {
	START,
	END,
	FONTS_START,
	FONTS_END,
	CARET_START,
	CARET_END,
	PRESET_FILES,
	DEFAULT_MONO_FONTS,
	DEFAULT_SANS_FONTS,
	NOTEBOOK_MONO_FONT,
	AUX_SNAP_ORIGINAL,
	AUX_SNAP_PATCHED,
	SASH_ENABLE_ORIGINAL,
	SASH_ENABLE_PATCHED,
	SHOW_ICONS_ORIGINAL,
	SHOW_ICONS_PATCHED,
	ICON_CLICK_TOGGLE_ORIGINAL,
	ICON_CLICK_TOGGLE_PATCHED,
	VISIBLE_FORCE_ORIGINAL,
	VISIBLE_FORCE_PATCHED,
	EARLY_RETURN_ORIGINAL,
	EARLY_RETURN_PATCHED,
	RAIL_CTOR_ORIGINAL,
	RAIL_CTOR_PATCHED,
	RAIL_SET_VISIBLE_ORIGINAL,
	RAIL_SET_VISIBLE_PATCHED,
	RAIL_MIN_ORIGINAL,
	RAIL_MIN_PATCHED,
	RAIL_MAX_ORIGINAL,
	RAIL_MAX_PATCHED,
	RAIL_METHODS_ANCHOR,
	RAIL_METHODS,
	RAIL_PATCHES,
	AUX_VERTICAL_OPTIONS_ORIGINAL,
	AUX_VERTICAL_OPTIONS_PATCHED,
	AUX_VERTICAL_CAPACITY_ORIGINAL,
	AUX_VERTICAL_CAPACITY_PATCHED,
	AUX_VERTICAL_SIZE_ORIGINAL,
	AUX_VERTICAL_SIZE_PATCHED,
	AUX_VERTICAL_PATCHES,
	EXTERNAL_JS_SOURCE,
	HTML_SCRIPT_START,
	HTML_SCRIPT_END,
	EXTERNAL_JS_MARKER,
	EXTERNAL_JS_ICON_COUNT_RE,
	setExternalIconCount,
	sha256Checksum,
	escapeQuote,
	normalizePreset,
	hasBlock,
	stripBlock,
	stripFontsBlock,
	stripCaretBlocks,
	stripHtmlInjection,
	isOwnExternalJs,
	composeWorkbenchHtml,
	readPresetCss,
	generateFontCSS,
	composeWorkbenchCss,
	generateStyleFromObject,
	generateWebviewCSS,
	fixWebviewCSP,
	patchWebviewHtml,
	patchRendererScript,
	resolvePaths,
	findPristine,
	configKey,
	updateProductChecksum,
	createEngine,
};

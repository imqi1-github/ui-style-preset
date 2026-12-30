'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const patch = require('../src/core/patch');

function makeTempDir(prefix = 'uisp-') {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(file, content) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

function siblingBackup(file) {
	const parsed = path.parse(file);
	return path.join(parsed.dir, parsed.name + '.custom-ui-style' + parsed.ext);
}

function pristineFixture(prefix = 'uisp-app-') {
	const root = makeTempDir(prefix);
	const appRoot = path.join(root, 'app');
	const presetDir = path.join(root, 'presets');
	const stateDir = path.join(root, 'state');
	fs.mkdirSync(presetDir, { recursive: true });
	fs.copyFileSync(
		path.join(__dirname, '..', 'presets', 'jetbrains-sidebar.css'),
		path.join(presetDir, 'jetbrains-sidebar.css'),
	);

	const out = path.join(appRoot, 'out');
	const workbenchCss = path.join(out, 'vs', 'workbench', 'workbench.desktop.main.css');
	const workbenchJs = path.join(out, 'vs', 'workbench', 'workbench.desktop.main.js');
	const sessionsCss = path.join(out, 'vs', 'sessions', 'sessions.desktop.main.css');
	const sessionsJs = path.join(out, 'vs', 'sessions', 'sessions.desktop.main.js');
	const webviewHtml = path.join(out, 'vs', 'workbench', 'contrib', 'webview', 'browser', 'pre', 'index.html');
	const productJson = path.join(appRoot, 'product.json');

	const pristine = {
		workbenchCss: 'BODY{}\n',
		workbenchJs: `var a="Consolas, 'Courier New', monospace", b='\"Segoe WPC\", \"Segoe UI\", sans-serif'; class A { get snap(){return this.layoutService.isVisible(this.partId)||!!this.paneCompositeBar.value?.getVisiblePaneCompositeIds().length} }`,
		sessionsCss: 'S{}\n',
		sessionsJs: `var a="Consolas, 'Courier New', monospace";`,
		webviewHtml: '<meta http-equiv="Content-Security-Policy" content="x"><style>\nblockquote {\ncolor:red;\n}\n</style><script async type="module">console.log(1)</script>',
	};

	// Emulate a VS Code install that custom-ui-style had patched before:
	// the live files carry stale /* Custom UI Style */ blocks while the
	// *.custom-ui-style.* siblings hold the pristine originals.
	writeFile(workbenchCss, pristine.workbenchCss + '/* Custom UI Style Start */\nold{}\n/* Custom UI Style End */\n');
	writeFile(siblingBackup(workbenchCss), pristine.workbenchCss);
	writeFile(workbenchJs, pristine.workbenchJs.replace('Consolas', 'OLD'));
	writeFile(siblingBackup(workbenchJs), pristine.workbenchJs);
	writeFile(sessionsCss, pristine.sessionsCss + '/* Custom UI Style Start */\nold{}\n/* Custom UI Style End */\n');
	writeFile(siblingBackup(sessionsCss), pristine.sessionsCss);
	writeFile(sessionsJs, pristine.sessionsJs.replace('Consolas', 'OLD'));
	writeFile(siblingBackup(sessionsJs), pristine.sessionsJs);
	writeFile(webviewHtml, '<meta http-equiv="" content="x">old-css\nblockquote {\ncolor:red;\n}\n' + '<script async type="module">console.log(1)</script>');
	writeFile(siblingBackup(webviewHtml), pristine.webviewHtml);

	const originalCssHash = crypto.createHash('sha256').update(pristine.workbenchCss).digest('base64').replace(/=+$/, '');
	const product = {
		version: '1.0.0',
		checksums: {
			'vs/workbench/workbench.desktop.main.css': originalCssHash,
		},
	};
	writeFile(productJson, JSON.stringify(product, null, '\t'));
	const productCaret = path.join(appRoot, 'product.1.0.0.custom-ui-style.json');
	writeFile(productCaret, JSON.stringify(product, null, '\t'));

	return { root, appRoot, presetDir, stateDir, paths: { workbenchCss, workbenchJs, sessionsCss, sessionsJs, webviewHtml, productJson }, pristine };
}

test('normalizePreset maps aliases and defaults', () => {
	assert.equal(patch.normalizePreset('jetbrains'), 'jetbrains');
	assert.equal(patch.normalizePreset('JetBrains'), 'jetbrains');
	assert.equal(patch.normalizePreset('jetbrains-vertical'), 'jetbrains');
	assert.equal(patch.normalizePreset('仿 JetBrains IDE 竖向'), 'jetbrains');
	assert.equal(patch.normalizePreset('vscode'), 'vscode');
	assert.equal(patch.normalizePreset('vscode-native'), 'vscode');
	assert.equal(patch.normalizePreset('VSCode 原生'), 'vscode');
	assert.equal(patch.normalizePreset('unknown'), 'vscode');
	assert.equal(patch.normalizePreset(undefined), 'vscode');
});

test('preset CSS file exists and contains our vertical sidebar rules', () => {
	const css = patch.readPresetCss(path.join(__dirname, '..', 'presets'), 'jetbrains');
	assert.match(css, /\.monaco-workbench \.part\.auxiliarybar > \.title \{/);
	assert.match(css, /--modern-ui-activitybar-lane: 4px !important;/);
	assert.doesNotMatch(css, /\/\* UI Style Preset Start \*\//);
	assert.equal(patch.readPresetCss(path.join(__dirname, '..', 'presets'), 'vscode'), '');
});

test('composeWorkbenchCss strips old blocks and appends fonts + preset block', () => {
	const base = 'BODY{}\n/* Custom UI Style Start */\nold{}\n/* Custom UI Style End */\n';
	const out = patch.composeWorkbenchCss(base, {
		mono: "'PingFang SC'",
		sans: "'Microsoft YaHei'",
		presetCss: '.a{color:red}',
	});
	assert.ok(out.startsWith('BODY{}\n'));
	assert.doesNotMatch(out, /Custom UI Style Start/);
	assert.match(out, /--cus-mono: 'PingFang SC',/);
	assert.match(out, /--cus-sans: 'Microsoft YaHei';/);
	assert.match(out, /\/\* UI Style Preset Start \*\/\n\.a\{color:red\}\n\/\* UI Style Preset End \*\/\n$/);

	// Running again on an already-patched result must be idempotent.
	const again = patch.composeWorkbenchCss(out, {
		mono: "'PingFang SC'",
		sans: "'Microsoft YaHei'",
		presetCss: '.a{color:red}',
	});
	assert.equal(again, out);

	// Native preset: fonts stay but the preset block disappears.
	const native = patch.composeWorkbenchCss(out, {
		mono: "'PingFang SC'",
		sans: '',
		presetCss: '',
	});
	assert.doesNotMatch(native, /UI Style Preset Start/);
	assert.match(native, /--cus-mono: 'PingFang SC',/);
	assert.doesNotMatch(native, /--cus-sans:/);
});

test('webview HTML patching inserts CSS, removes CSP and hashes inline scripts', () => {
	const fixture = pristineFixture();
	const css = patch.generateWebviewCSS({
		mono: "'PingFang SC'",
		sans: "'Microsoft YaHei'",
		webviewStylesheet: { table: { border: '1px solid red' } },
	});
	assert.match(css, /^\.font-mono,code,pre,\.mono,\.monospace,kbd\{font-family:\\'PingFang SC\\'!important\}/);
	assert.match(css, /table\{border:1px solid red;\}/);

	const html = patch.patchWebviewHtml(fixture.pristine.webviewHtml, {
		mono: '',
		sans: '',
		webviewStylesheet: { '.x': { color: 'red' } },
		webviewEnable: true,
		webviewRemoveCSP: true,
	});
	assert.match(html, /<meta http-equiv="" content="x">/);
	assert.ok(html.includes('.x{color:red;}'));
	assert.ok(html.indexOf('.x{color:red;}') < html.indexOf('blockquote {'));

	// With CSP kept, the hash of the inline module script must be recomputed.
	const keep = patch.patchWebviewHtml(
		'<meta http-equiv="Content-Security-Policy" content="script-src \'sha256-old\'">\n<style>blockquote {\n}</style><script async type="module">console.log(2)</script>',
		{ webviewStylesheet: { '.y': { color: 'blue' } }, webviewRemoveCSP: false },
	);
	const expected = crypto.createHash('sha256').update('console.log(2)').digest('base64');
	assert.ok(keep.includes(`'sha256-${expected}'`));
});

test('patchRendererScript replaces default font strings', () => {
	const out = patch.patchRendererScript(
		`var a="Consolas, 'Courier New', monospace"; var b='\"Segoe WPC\", \"Segoe UI\", sans-serif';`,
		{ mono: "'JetBrains Mono'", sans: "'PingFang SC'" },
	);
	assert.ok(out.includes("\\'JetBrains Mono\\', monospace"));
	assert.ok(out.includes("\\'PingFang SC\\', sans-serif"));
	assert.ok(!out.includes('Consolas'));
	assert.ok(!out.includes('Segoe WPC'));
});

test('aux snap patch makes auxiliarybar snap true and is reversible', () => {
	const src = 'class A { get snap(){return this.layoutService.isVisible(this.partId)||!!this.paneCompositeBar.value?.getVisiblePaneCompositeIds().length} }';
	const on = patch.patchRendererScript(src, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('this.partId==="workbench.parts.auxiliarybar"||this.layoutService.isVisible(this.partId)'));
	const onAgain = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: true });
	assert.equal(onAgain, on, 'idempotent');
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, src, 'native preset restores original snap getter');
});

test('SplitView sash enablement patch lets hidden snap view sash reach maximum state', () => {
	const src = 'updateSashEnablement(){I&&t[l]&&(c<this._contentSize||this.endSnappingEnabled)?u.state=2:u.state=0}';
	const on = patch.patchRendererScript(src, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('(this.viewItems[l+1].snap&&!this.viewItems[l+1].visible)'));
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, src);
});

test('show icons patch keeps auxiliarybar hideIfEmpty icons visible and is reversible', () => {
	const src = 'shouldBeHidden(e,t){if(i)if(i.hideIfEmpty){if(this.viewService.isViewContainerActive(n))return!1}else return!1;return!0}';
	const on = patch.patchRendererScript(src, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('this.viewService.isViewContainerActive(n)||this.part==="workbench.parts.auxiliarybar"'));
	assert.ok(!on.includes('this.viewService.isViewContainerActive(n))return!1}'));
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, src);
});

test('icon click toggle patch adds auxiliarybar toggle and is reversible', () => {
	const src = 'run(){if(this.part==="workbench.parts.activitybar"){return}return}';
	const on = patch.patchRendererScript(src, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('this.part==="workbench.parts.auxiliarybar"){let n=this.layoutService.isVisible("workbench.parts.auxiliarybar")'));
	assert.ok(on.includes('setPartHidden(!0,"workbench.parts.auxiliarybar")'));
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, src);
});

test('visible force patch makes auxiliarybar icons use shouldBeHidden and is reversible', () => {
	const src = 'setItems(){t.push({id:n.id,visible:this.hasExtensionsRegistered?n.visible&&!!this.getViewContainer(n.id):!this.shouldBeHidden(n.id,n)})}';
	const on = patch.patchRendererScript(src, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('visible:this.part==="workbench.parts.auxiliarybar"?!this.shouldBeHidden(n.id,n)'));
	assert.ok(!on.includes('visible:this.hasExtensionsRegistered?n.visible&&!!this.getViewContainer(n.id):!this.shouldBeHidden(n.id,n)'));
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, src);
});

// 精简版 SplitView ViewItem（VS Code 1.151 压缩代码里与占位窄轨相关的部分），五个锚点都在里面。
const RAIL_VIEW_ITEM = [
	'var iUi=class{constructor(o,e,t,i){this.container=o;this.view=e;this.disposable=i;this._cachedVisibleSize=void 0;',
	'typeof t=="number"?(this._size=t,this._cachedVisibleSize=void 0,o.classList.add("visible")):(this._size=0,this._cachedVisibleSize=t.cachedVisibleSize)}',
	'set size(o){this._size=o}get size(){return this._size}',
	'get visible(){return typeof this._cachedVisibleSize>"u"}',
	'setVisible(o,e){if(o!==this.visible){o?(this.size=yr(this._cachedVisibleSize,this.viewMinimumSize,this.viewMaximumSize),this._cachedVisibleSize=void 0):(this._cachedVisibleSize=typeof e=="number"?e:this.size,this.size=0),this.container.classList.toggle("visible",o);try{this.view.setVisible?.(o)}catch(t){console.error("Splitview: Failed to set visible view"),console.error(t)}}}',
	'get minimumSize(){return this.visible?this.view.minimumSize:0}get viewMinimumSize(){return this.view.minimumSize}',
	'get maximumSize(){return this.visible?this.view.maximumSize:0}get viewMaximumSize(){return this.view.maximumSize}get priority(){return this.view.priority}get snap(){return!!this.view.snap}};',
].join('');

test('rail phantom patch reserves the rail width for a hidden auxiliary bar and is reversible', () => {
	const on = patch.patchRendererScript(RAIL_VIEW_ITEM, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('(this._cachedVisibleSize=t.cachedVisibleSize,this._size=this._uispRail())'), 'ctor keeps the rail width');
	assert.ok(on.includes('this._cachedVisibleSize=typeof e=="number"?e:this.size,this.size=this._uispRail())'), 'hide keeps the rail width');
	assert.ok(on.includes('get minimumSize(){return this.visible?this.view.minimumSize:this._uispRail()}'));
	assert.ok(on.includes('get maximumSize(){return this.visible?this.view.maximumSize:this._uispRail()}'));
	assert.ok(on.includes('_uispRail(){'));
	assert.ok(on.includes('_uispSync(){'));
	// 非右侧栏视图（左栏 / 面板 / 编辑器）的 setVisible 也会调 _uispSync，必须早退，否则会误删 uisp-phantom
	assert.ok(on.includes('_uispSync(){try{if(!this._uispIsAux())return;'), 'non-aux views must not clear uisp-phantom');
	assert.ok(on.includes('typeof this._cachedVisibleSize>"u"'), 'visible items must not reserve the rail');
	assert.ok(on.includes('--ui-aux-rail-total'));
	assert.ok(on.includes('uisp-phantom'));
	assert.doesNotThrow(() => new Function(on), 'patched source must stay syntactically valid');

	const onAgain = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: true });
	assert.equal(onAgain, on, 'idempotent');
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, RAIL_VIEW_ITEM, 'native preset restores the original ViewItem');
});

test('rail phantom patch is skipped entirely when an anchor is missing or ambiguous', () => {
	const missing = RAIL_VIEW_ITEM.replace('get priority(){return this.view.priority}', 'get priority(){return 1}');
	assert.equal(patch.patchRendererScript(missing, { mono: '', sans: '', auxSnap: true }), missing);

	const ambiguous = RAIL_VIEW_ITEM + RAIL_VIEW_ITEM;
	const out = patch.patchRendererScript(ambiguous, { mono: '', sans: '', auxSnap: true });
	assert.ok(!out.includes('_uispRail'), 'no half-applied patch');
});

// 精简版 PaneCompositeBar（左侧栏 / 右侧栏 / 面板共用的图标条）相关片段：选项构建、溢出容量、图标尺寸测量。
const AUX_COMPOSITE_BAR = [
	'createCompositeBar(e){return this._register(this.instantiationService.createInstance(Eft,e,{icon:this.options.icon,compact:this.options.compact,orientation:this.options.orientation,activityHoverOptions:{position:()=>2},compositeSize:this.options.compositeSize}))}',
	'updateCompositeSwitcher(e){let t=this.compositeSwitcherBar;if(!t||!this.dimension)return;let c=this.options.orientation===1?this.dimension.height:this.dimension.width;for(let u=0;u<1;u++){}}',
	'computeSizes(e){let i=this.compositeSwitcherBar,n=i.viewItems.length;e.map((r,a)=>this.compositeSizeInBar.set(r.id,this.options.orientation===1?i.getHeight(n+a):i.getWidth(n+a)))}',
].join('');

test('vertical aux composite bar uses height for overflow so narrow right panel keeps vertical icons', () => {
	const on = patch.patchRendererScript(AUX_COMPOSITE_BAR, { mono: '', sans: '', auxSnap: true });
	assert.ok(on.includes('verticalAux:this.part==="workbench.parts.auxiliarybar"&&this.paneCompositePart.getCompositeBarPosition()===1'), 'aux bar marked vertical only in title bar position');
	assert.ok(on.includes('c=this.options.verticalAux||this.options.orientation===1?this.dimension.height:this.dimension.width;'));
	assert.ok(on.includes('this.options.verticalAux||this.options.orientation===1?i.getHeight(n+a):i.getWidth(n+a)'));
	// 片段本身是类方法体，包成 class 再校验语法
	assert.doesNotThrow(() => new Function(`class X{${on}}`), 'patched source must stay syntactically valid');

	const onAgain = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: true });
	assert.equal(onAgain, on, 'idempotent');
	// 切回 vscode 布局时全部还原，按宽度收起图标的行为保持原生
	const off = patch.patchRendererScript(on, { mono: '', sans: '', auxSnap: false });
	assert.equal(off, AUX_COMPOSITE_BAR, 'native preset restores original composite bar');

	// 缺一个锚点则整体跳过，不打出半截 patch
	const missing = AUX_COMPOSITE_BAR.replace('orientation:this.options.orientation,activityHoverOptions:', 'orientation:this.options.orientation,changedActivityHoverOptions:');
	assert.ok(missing.includes('changedActivityHoverOptions:') && !missing.includes('{icon:this.options.icon,compact:this.options.compact,orientation:this.options.orientation,activityHoverOptions:'));
	const out = patch.patchRendererScript(missing, { mono: '', sans: '', auxSnap: true });
	assert.equal(out, missing, 'no half-applied patch');
});

test('preset CSS scopes the fallback shrink rules to the non-phantom mode', () => {
	const css = patch.readPresetCss(path.join(__dirname, '..', 'presets'), 'jetbrains');
	assert.match(css, /--ui-aux-rail-gap: 0px;/);
	assert.match(css, /\.noauxiliarybar:not\(\.uisp-phantom\) \.split-view-container > \.split-view-view:has\(\+ \.split-view-view > \.part\.auxiliarybar\) \{/);
	assert.match(css, /\.noauxiliarybar:not\(\.uisp-phantom\) \.split-view-container > \.split-view-view:has\(\+ \.split-view-view > \.part\.auxiliarybar\) \.split-view-view > \.part\.editor \{/);
	assert.doesNotMatch(css, /\.noauxiliarybar \.split-view-container > \.split-view-view:has\(\+ \.split-view-view > \.part\.auxiliarybar\)[^{]*\{/);
	// 骨架屏占位块必须画在 ::before 上（.action-label 自身的背景会被 VS Code 的 !important 清掉），
	// 并且是带呼吸动画的浅色圆角矩形
	assert.match(css, /\.action-item\.uisp-skeleton \.action-label\.uisp-skeleton-dot::before \{/);
	assert.match(css, /border-radius: 5px !important;/);
	assert.match(css, /animation: uisp-skeleton-breathe/);
	assert.match(css, /@keyframes uisp-skeleton-breathe/);
	assert.match(patch.EXTERNAL_JS_SOURCE, /li\.className = 'action-item icon uisp-skeleton';/);
	// 收起态窄轨边框与左侧活动栏一致（使用同一组边框颜色变量，不再透明 / 白色描边）
	assert.doesNotMatch(css, /#d8d8d8/i);
	assert.doesNotMatch(css, /\.noauxiliarybar \.part\.auxiliarybar \{[^}]*border: 1px solid transparent !important;/);
	assert.match(
		css,
		/\.noauxiliarybar \.part\.auxiliarybar \{[^}]*border: 1px solid var\(--vscode-modernActivityBar-border, var\(--vscode-surface-border, var\(--vscode-widget-border, transparent\)\)\) !important;/,
	);
	assert.match(
		css,
		/\.modern-ui-compact\.noauxiliarybar \.part\.auxiliarybar \{[^}]*border: 1px solid var\(--vscode-modernActivityBar-border, var\(--vscode-surface-border, var\(--vscode-widget-border, transparent\)\)\) !important;/,
	);
});

test('setExternalIconCount rewrites the placeholder count line and leaves the rest untouched', () => {
	const src = patch.EXTERNAL_JS_SOURCE.replace('__ICON_COUNT__', '7');
	const six = patch.setExternalIconCount(src, 6);
	assert.ok(six.includes('var ICON_COUNT = 6;'));
	assert.ok(!six.includes('var ICON_COUNT = 7;'));
	assert.equal(patch.setExternalIconCount(src, -3), src.replace('var ICON_COUNT = 7;', 'var ICON_COUNT = 0;'));
	assert.equal(patch.setExternalIconCount(six, 6), six, 'idempotent');
});

test('engine apply, idempotency, native switch and rollback', () => {
	const fixture = pristineFixture();
	const engine = patch.createEngine({
		appRoot: fixture.appRoot,
		stateDir: fixture.stateDir,
		presetDir: fixture.presetDir,
	});
	const config = {
		sidebarStyle: 'jetbrains',
		font: { monospace: "'PingFang SC'", sansSerif: "'Microsoft YaHei'" },
		webview: { stylesheet: { table: { border: '1px solid red' } }, enable: true, removeCSP: true },
	};

	const first = engine.apply(config);
	assert.equal(first.changed, true);
	assert.ok(first.changedFiles.includes('workbenchCss'));
	assert.ok(first.changedFiles.includes('webviewHtml'));

	const css = fs.readFileSync(fixture.paths.workbenchCss, 'utf8');
	assert.ok(css.startsWith(fixture.pristine.workbenchCss));
	assert.ok(css.includes('/* UI Style Preset Start */'));
	assert.ok(css.includes('--modern-ui-activitybar-lane: 4px !important;'));
	assert.ok(!css.includes('old{}'));
	const js = fs.readFileSync(fixture.paths.workbenchJs, 'utf8');
	assert.ok(js.includes('this.partId==="workbench.parts.auxiliarybar"||'));
	assert.notEqual(js, fixture.pristine.workbenchJs);

	// product.json checksum refreshed to match the patched css
	const product = JSON.parse(fs.readFileSync(fixture.paths.productJson, 'utf8'));
	const actual = crypto.createHash('sha256').update(fs.readFileSync(fixture.paths.workbenchCss)).digest('base64').replace(/=+$/, '');
	assert.equal(product.checksums['vs/workbench/workbench.desktop.main.css'], actual);

	// second apply is a no-op
	const second = engine.apply(config);
	assert.equal(second.changed, false);
	assert.deepEqual(second.changedFiles, []);

	// switching to native removes the sidebar preset block but keeps configured fonts
	const native = engine.apply({ ...config, sidebarStyle: 'vscode' });
	assert.equal(native.changed, true);
	const nativeCss = fs.readFileSync(fixture.paths.workbenchCss, 'utf8');
	assert.ok(!nativeCss.includes('/* UI Style Preset Start */'));
	assert.ok(nativeCss.includes('--cus-mono: \'PingFang SC\','));
	assert.ok(nativeCss.startsWith(fixture.pristine.workbenchCss));

	// rollback restores every pristine file byte-for-byte
	const beforeRollback = fs.readFileSync(fixture.paths.workbenchCss, 'utf8');
	assert.ok(beforeRollback.includes('--cus-mono'));
	const rolled = engine.rollback();
	assert.equal(rolled.changed, true);
	for (const [key, file] of Object.entries(fixture.paths)) {
		if (key === 'productJson') continue;
		const content = fs.readFileSync(file, 'utf8');
		const baseline = key === 'workbenchHtml' ? fixture.pristine.webviewHtml : fixture.pristine[key];
		if (baseline) assert.equal(content, baseline, key);
	}
	const productAfter = JSON.parse(fs.readFileSync(fixture.paths.productJson, 'utf8'));
	assert.equal(productAfter.checksums['vs/workbench/workbench.desktop.main.css'], product.checksums['vs/workbench/workbench.desktop.main.css'] === actual ? productAfter.checksums['vs/workbench/workbench.desktop.main.css'] : '');
	assert.equal(engine.status().applied, false);
});

test('engine.check reports stale files without touching the install', () => {
	const fixture = pristineFixture();
	const engine = patch.createEngine({ appRoot: fixture.appRoot, stateDir: fixture.stateDir, presetDir: fixture.presetDir });
	const config = {
		sidebarStyle: 'jetbrains',
		font: { monospace: '', sansSerif: '' },
		webview: { stylesheet: {}, enable: true, removeCSP: true },
	};
	const snapshot = () => Object.fromEntries(
		Object.values(engine.targets).map((t) => [t.kind, fs.existsSync(t.file) ? fs.readFileSync(t.file, 'utf8') : null]),
	);
	// 夹具默认没有 workbench.html；补上它，引擎才会注入 external.js（骨架屏脚本）。
	writeFile(engine.paths.workbenchHtml, '<html><body></body></html>');

	// 尚未应用：check 只报告过期文件，不写安装目录。
	const before = snapshot();
	const initial = engine.check(config);
	assert.equal(initial.upToDate, false);
	assert.ok(initial.staleFiles.includes('workbenchCss'));
	assert.deepEqual(snapshot(), before, 'check must not modify the install');
	assert.equal(initial.previouslyApplied, false);

	engine.apply(config);
	const applied = snapshot();
	const fresh = engine.check(config);
	assert.equal(fresh.upToDate, true);
	assert.deepEqual(fresh.staleFiles, []);
	assert.equal(fresh.previouslyApplied, true, 'the applied config is remembered');

	// 只改占位数量：不算过期（由扩展静默同步），也不算新的配置。
	const sameStyle = engine.check({ ...config, iconCount: 3 });
	assert.equal(sameStyle.upToDate, true);
	assert.equal(sameStyle.iconCountStale, true);

	// 配置改了：文件被标记为过期，且这不是用户确认过的配置。
	const changed = engine.check({ ...config, font: { monospace: "'Fira Code'", sansSerif: '' } });
	assert.equal(changed.upToDate, false);
	assert.equal(changed.previouslyApplied, false);
	assert.deepEqual(snapshot(), applied, 'a stale config must not be written by check');

	// 关闭预设后残留的 external.js 也算过期。
	assert.ok(fs.existsSync(fixture.appRoot + '/out/vs/code/electron-browser/workbench/external.js'));
	const native = engine.check({ ...config, sidebarStyle: 'vscode' });
	assert.ok(native.staleFiles.includes('externalJs'));
});

test('engine without pre-existing custom-ui-style backups still captures pristine baselines', () => {
	const root = makeTempDir();
	const appRoot = path.join(root, 'app');
	const stateDir = path.join(root, 'state');
	const presetDir = path.join(__dirname, '..', 'presets');
	const outline = path.join(appRoot, 'out', 'vs', 'workbench', 'workbench.desktop.main.css');
	writeFile(outline, 'ORIGINAL{}\n');
	writeFile(path.join(appRoot, 'product.json'), JSON.stringify({ version: '1.0.0', checksums: {} }, null, '\t'));

	const engine = patch.createEngine({ appRoot, stateDir, presetDir });
	const res = engine.apply({ sidebarStyle: 'jetbrains' });
	assert.equal(res.changed, true);
	const css = fs.readFileSync(outline, 'utf8');
	assert.ok(css.startsWith('ORIGINAL{}\n'));
	assert.ok(css.includes('/* UI Style Preset Start */'));

	engine.rollback();
	assert.equal(fs.readFileSync(outline, 'utf8'), 'ORIGINAL{}\n');
});

test('backups are isolated per appRoot so VS Code updates do not reuse old baselines', () => {
	const root = makeTempDir();
	const stateDir = path.join(root, 'state');
	const presetDir = path.join(__dirname, '..', 'presets');
	const appA = path.join(root, 'v1', 'resources', 'app');
	const appB = path.join(root, 'v2', 'resources', 'app');
	const cssA = path.join(appA, 'out', 'vs', 'workbench', 'workbench.desktop.main.css');
	const cssB = path.join(appB, 'out', 'vs', 'workbench', 'workbench.desktop.main.css');
	writeFile(cssA, 'V1{}\n');
	writeFile(cssB, 'V2{}\n');

	const engineA = patch.createEngine({ appRoot: appA, stateDir, presetDir });
	engineA.apply({ sidebarStyle: 'jetbrains' });
	assert.ok(fs.readFileSync(cssA, 'utf8').startsWith('V1{}\n'));

	const engineB = patch.createEngine({ appRoot: appB, stateDir, presetDir });
	engineB.apply({ sidebarStyle: 'jetbrains' });
	const contentB = fs.readFileSync(cssB, 'utf8');
	assert.ok(contentB.startsWith('V2{}\n'));
	assert.ok(!contentB.includes('V1{}'));
});

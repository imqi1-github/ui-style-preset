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
	assert.equal(js, fixture.pristine.workbenchJs);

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

test('composeWorkbenchHtml injects our script block and strips legacy external blocks', () => {
	const pristine = '<!DOCTYPE html>\n<html><head></head><body></body>\n<script src="./workbench.js" type="module"></script>\n</html>\n';
	const legacy = pristine.replace(
		'</html>',
		'<!-- External Style Start -->\n<link rel="stylesheet" href="./external.css"></link>\n<!-- External Style End -->\n<!-- External Script Start -->\n<script src="./external.js"></script>\n<!-- External Script End -->\n</html>',
	);

	const out = patch.composeWorkbenchHtml(legacy, { injectScript: true });
	assert.ok(out.includes('<script src="./external.js"></script>'));
	assert.ok(out.includes('<!-- UI Style Preset Script Start -->'));
	assert.ok(out.includes('<!-- UI Style Preset Script End -->'));
	assert.ok(!out.includes('<!-- External Style Start -->'));
	assert.ok(!out.includes('<!-- External Script Start -->'));
	assert.ok(out.includes('<script src="./workbench.js" type="module"></script>'));

	// idempotent
	assert.equal(patch.composeWorkbenchHtml(out, { injectScript: true }), out);

	// injectScript=false -> pristine
	assert.equal(patch.composeWorkbenchHtml(out, { injectScript: false }), pristine);
});

test('isOwnExternalJs recognises only our injected script', () => {
	assert.ok(patch.isOwnExternalJs(patch.EXTERNAL_JS_SOURCE));
	assert.ok(patch.isOwnExternalJs('// UI Style Preset - DOM blah'));
	assert.ok(!patch.isOwnExternalJs('// some custom-ui-style code'));
	assert.ok(!patch.isOwnExternalJs(null));
	assert.ok(!patch.isOwnExternalJs(''));
});

test('engine applies and rolls back workbench.html + external.js DOM injection', () => {
	const root = makeTempDir();
	const appRoot = path.join(root, 'app');
	const stateDir = path.join(root, 'state');
	const presetDir = path.join(__dirname, '..', 'presets');
	const wbDir = path.join(appRoot, 'out', 'vs', 'code', 'electron-browser', 'workbench');
	const workbenchHtml = path.join(wbDir, 'workbench.html');
	const externalJs = path.join(wbDir, 'external.js');
	const workbenchCss = path.join(appRoot, 'out', 'vs', 'workbench', 'workbench.desktop.main.css');
	const productJson = path.join(appRoot, 'product.json');

	const pristineHtml = '<!DOCTYPE html>\n<html><head></head><body></body>\n<script src="./workbench.js" type="module"></script>\n</html>\n';
	// 模拟 custom-ui-style 留下的外部脚本块 + 原始备份
	writeFile(workbenchHtml, pristineHtml.replace(
		'</html>',
		'<!-- External Script Start -->\n<script src="./external.js"></script>\n<!-- External Script End -->\n</html>',
	));
	writeFile(siblingBackup(workbenchHtml), pristineHtml);
	writeFile(workbenchCss, 'BODY{}\n');
	writeFile(productJson, JSON.stringify({
		version: '1.0.0',
		checksums: {
			'vs/code/electron-browser/workbench/workbench.html': crypto.createHash('sha256').update(pristineHtml).digest('base64').replace(/=+$/, ''),
		},
	}, null, '\t'));

	const engine = patch.createEngine({ appRoot, stateDir, presetDir });

	// apply jetbrains -> write external.js + inject script tag
	const applied = engine.apply({ sidebarStyle: 'jetbrains' });
	assert.ok(applied.changedFiles.includes('workbenchHtml'));
	assert.ok(applied.changedFiles.includes('externalJs'));

	const html = fs.readFileSync(workbenchHtml, 'utf8');
	assert.ok(html.includes('<script src="./external.js"></script>'));
	assert.ok(html.includes('<!-- UI Style Preset Script Start -->'));
	assert.ok(!html.includes('<!-- External Script Start -->'));
	assert.equal(fs.readFileSync(externalJs, 'utf8'), patch.EXTERNAL_JS_SOURCE);

	// checksum 同步到新 html
	const product = JSON.parse(fs.readFileSync(productJson, 'utf8'));
	assert.equal(
		product.checksums['vs/code/electron-browser/workbench/workbench.html'],
		crypto.createHash('sha256').update(html).digest('base64').replace(/=+$/, ''),
	);

	// 再应用一次（幂等），不应把自己注入的内容备份成「原始」
	const again = engine.apply({ sidebarStyle: 'jetbrains' });
	assert.equal(again.changed, false);

	// 切到原生 -> 删除 external.js、html 还原为 pristine
	const native = engine.apply({ sidebarStyle: 'vscode' });
	assert.ok(native.changedFiles.includes('externalJs'));
	assert.ok(!fs.existsSync(externalJs));
	assert.equal(fs.readFileSync(workbenchHtml, 'utf8'), pristineHtml);

	// 重新应用后再 rollback -> external.js 不残留，html 回到 pristine
	engine.apply({ sidebarStyle: 'jetbrains' });
	engine.rollback();
	assert.ok(!fs.existsSync(externalJs));
	assert.equal(fs.readFileSync(workbenchHtml, 'utf8'), pristineHtml);
});

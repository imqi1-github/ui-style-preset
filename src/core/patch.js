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

const BLOCK_RE = /\/\* UI Style Preset Start \*\/\r?\n[\s\S]*?\r?\n\/\* UI Style Preset End \*\/(?:\r?\n)?/g;
const FONTS_BLOCK_RE = /\/\* UI Style Preset Fonts Start \*\/\r?\n[\s\S]*?\r?\n\/\* UI Style Preset Fonts End \*\/(?:\r?\n)?/g;
const CARET_BLOCK_RE = /\/\* Custom UI Style Start \*\/[\s\S]*?\/\* Custom UI Style End \*\//g;

function sha256Checksum(buffer) {
	return crypto.createHash('sha256').update(buffer).digest('base64').replace(/=+$/, '');
}

function escapeQuote(str) {
	return String(str).replaceAll("'", "\\'").replaceAll('"', '\\"');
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
	// Normalize any earlier aux-snap / sash-enable patches first (reversible).
	out = out.replaceAll(AUX_SNAP_PATCHED, AUX_SNAP_ORIGINAL);
	out = out.replaceAll(SASH_ENABLE_PATCHED, SASH_ENABLE_ORIGINAL);
	if (options.auxSnap) {
		out = out.replaceAll(AUX_SNAP_ORIGINAL, AUX_SNAP_PATCHED);
		out = out.replaceAll(SASH_ENABLE_ORIGINAL, SASH_ENABLE_PATCHED);
	}
	return out;
}

function resolvePaths(appRoot) {
	const outDir = path.join(appRoot, 'out');
	const workbenchDir = path.join(outDir, 'vs', 'workbench');
	const sessionsDir = path.join(outDir, 'vs', 'sessions');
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
		for (const target of Object.values(targets)) {
			if (!fs.existsSync(target.file) && !fs.existsSync(backupPath(target))) continue;
			const baseline = readBackup(target);
			if (baseline === null) continue;
			const key = target.kind;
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
			} else if (key === 'workbenchJs' || key === 'sessionsJs') {
				result[key] = patchRendererScript(baseline, {
					mono: options.font.monospace,
					sans: options.font.sansSerif,
					auxSnap: options.auxSnap,
				});
			} else if (key === 'webviewHtml') {
				result[key] = patchWebviewHtml(baseline, {
					mono: options.font.monospace,
					sans: options.font.sansSerif,
					webviewStylesheet: options.webview.stylesheet,
					webviewEnable: options.webview.enable,
					webviewRemoveCSP: options.webview.removeCSP,
				});
			}
		}
		return result;
	}

	function apply(config = {}) {
		const preset = normalizePreset(config.sidebarStyle);
		const options = {
			presetCss: readPresetCss(presetDir, preset),
			auxSnap: preset !== EMPTY_PRESET,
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

		// Make sure every existing target has a pristine baseline recorded before writing.
		for (const target of Object.values(targets)) {
			if (fs.existsSync(target.file)) ensureBackup(target);
		}

		const contents = buildContents(options);
		const changedFiles = [];
		for (const [key, content] of Object.entries(contents)) {
			const target = targets[key];
			const before = readFileIfExists(target.file);
			if (before === content) continue;
			writeFileAtomic(target.file, content);
			changedFiles.push(key);
		}

		// Refresh product.json checksums for every patched target whose file exists.
		// Custom UI Style patched product.json too, so this keeps VS Code from
		// complaining about modified installation files.
		const patchedFiles = Object.values(targets)
			.map((t) => t.file)
			.filter((f) => fs.existsSync(f));
		updateProductChecksum(paths.productJson, paths.outDir, patchedFiles);

		if (changedFiles.length > 0) {
			writeState({ preset, applied: true, updatedAt: new Date().toISOString() });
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
			writeState({ preset: EMPTY_PRESET, applied: false, updatedAt: new Date().toISOString() });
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

	return { paths, targets, apply, rollback, status };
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
	sha256Checksum,
	escapeQuote,
	normalizePreset,
	hasBlock,
	stripBlock,
	stripFontsBlock,
	stripCaretBlocks,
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
	updateProductChecksum,
	createEngine,
};

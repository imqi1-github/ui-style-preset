'use strict';

const vscode = require('vscode');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createEngine, normalizePreset, setExternalIconCount } = require('./core/patch');

const CONFIG_SCOPE = 'uiStylePreset';
const PAUSED_KEY = 'uiStylePreset.paused';

function debounce(fn, delay) {
	let timer;
	const wrapped = (...args) => {
		clearTimeout(timer);
		timer = setTimeout(() => fn(...args), delay);
	};
	wrapped.dispose = () => clearTimeout(timer);
	return wrapped;
}

function activate(context) {
	const output = vscode.window.createOutputChannel('UI Style Preset');
	context.subscriptions.push(output);
	const log = (message) => output.appendLine(`[${new Date().toISOString()}] ${message}`);

	const appRoot = vscode.env.appRoot;
	if (!appRoot) {
		log('无法获取 vscode.env.appRoot，扩展不生效');
		return;
	}

	const stateDir = path.join(os.homedir(), '.vscode-ui-style-preset');
	const presetDir = path.join(context.extensionPath, 'presets');
	const engine = createEngine({ appRoot, stateDir, presetDir });

	function getConfig() {
		const cfg = vscode.workspace.getConfiguration(CONFIG_SCOPE);
		return {
			sidebarStyle: normalizePreset(cfg.get('sidebarStyle', 'vscode')),
			font: {
				monospace: cfg.get('font.monospace', '') || '',
				sansSerif: cfg.get('font.sansSerif', '') || '',
			},
			webview: {
				stylesheet: cfg.get('webview.stylesheet', {}) || {},
				enable: cfg.get('webview.enable', true),
				removeCSP: cfg.get('webview.removeCSP', true),
			},
			watch: cfg.get('watch', true),
		};
	}

	const RESTART_MSG = 'UI Style Preset：设置已更新，需要完全退出并重启 VS Code 后生效';

	// 完全退出并重启 VS Code（沿用 custom-ui-style 的成熟做法，经实测可靠）：
	//   taskkill /F 强杀当前进程 -> PowerShell 轮询等待进程退出 -> 用 bin\code.cmd 重新拉起。
	// 不调用 workbench.action.quit（那会连 detach 出来的子进程一起带走，导致无法重启）。
	function relaunchVsCode() {
		if (process.platform !== 'win32') {
			// 非 Windows 仅退出，由用户手动重开。
			return vscode.commands.executeCommand('workbench.action.quit');
		}
		const appHomeDir = path.dirname(process.execPath);
		const exeName = path.basename(process.execPath, '.exe');
		let binary = null;
		const binDir = path.join(appHomeDir, 'bin');
		if (fs.existsSync(binDir)) {
			const launchers = fs.readdirSync(binDir).filter((f) => f.endsWith('.cmd') && !f.includes('-tunnel'));
			if (launchers.length) binary = path.join(binDir, launchers[0]);
		}
		if (!binary) return vscode.commands.executeCommand('workbench.action.quit');

		const checkScript = [
			'for ($i = 0; $i -lt 100; $i++) {',
			`    $vscodeProcess = Get-Process '${exeName}' -ErrorAction SilentlyContinue;`,
			'    if ($vscodeProcess -eq $null) {',
			'        exit',
			'    }',
			'    Start-Sleep -Milliseconds 100',
			'}',
		].join('');
		const batchScript = `taskkill /F /IM "${exeName}.exe" >nul && powershell -Command "${checkScript}" && "${binary}"`;

		spawn(process.env.comspec ?? 'cmd', [`/C ${batchScript}`], {
			detached: true,
			stdio: 'ignore',
			windowsVerbatimArguments: true,
		}).unref();
	}

	async function notifyRestart(message) {
		const choice = await vscode.window.showInformationMessage(message, '确定', '退出并重启');
		if (choice === '退出并重启') {
			await relaunchVsCode();
		}
	}

	function applyPreset(cfg) {
		try {
			const result = engine.apply({
				sidebarStyle: cfg.sidebarStyle,
				font: cfg.font,
				webview: cfg.webview,
				iconCount: readAuxBarIconCount(),
			});
			log(`apply preset=${cfg.sidebarStyle} changed=${result.changed} files=[${result.changedFiles.join(',')}]`);
			return result;
		} catch (error) {
			log(`apply failed: ${error && error.stack ? error.stack : error}`);
			vscode.window.showErrorMessage(`UI Style Preset 应用失败：${error.message}`);
			return { changed: false, changedFiles: [], error: true };
		}
	}

	// 骨架屏占位数量跟随「当前工作区」：external.js 是所有窗口共用的文件，这里静默改写其中
	// 一行（不触发「需要重启」的提示）；已经打开的窗口要等下次启动才会读到新值。
	function syncExternalIconCount() {
		try {
			const file = engine.paths.externalJs;
			if (!fs.existsSync(file)) return;
			const count = readAuxBarIconCount();
			if (!count) return;
			const content = fs.readFileSync(file, 'utf8');
			const next = setExternalIconCount(content, count);
			if (next === content) return;
			fs.writeFileSync(file, next);
			log(`骨架屏占位数量已同步为当前工作区的 ${count} 个`);
		} catch (error) {
			log(`同步骨架屏占位数量失败：${error && error.message ? error.message : error}`);
		}
	}

	context.subscriptions.push(
		vscode.commands.registerCommand('uiStylePreset.apply', async () => {
			await context.globalState.update(PAUSED_KEY, false);
			const cfg = getConfig();
			const result = applyPreset(cfg);
			if (result.error) return;
			if (normalizePreset(cfg.sidebarStyle) !== 'vscode') syncExternalIconCount();
			if (!result.changed) {
				vscode.window.showInformationMessage(`当前预设 "${cfg.sidebarStyle}" 已应用，无需重新加载`);
				return;
			}
			void notifyRestart('UI 风格预设已应用，请完全退出并重启 VS Code 后生效');
		}),
		vscode.commands.registerCommand('uiStylePreset.rollback', async () => {
			await context.globalState.update(PAUSED_KEY, true);
			try {
				const result = engine.rollback();
				log(`rollback changed=${result.changed} files=[${result.changedFiles.join(',')}]`);
				if (!result.changed) {
					vscode.window.showInformationMessage('当前没有注入中的 UI 风格预设');
					return;
				}
			} catch (error) {
				log(`rollback failed: ${error && error.stack ? error.stack : error}`);
				vscode.window.showErrorMessage(`UI Style Preset 还原失败：${error.message}`);
				return;
			}
			void notifyRestart('已移除 UI 风格预设，请完全退出并重启 VS Code 后生效');
		}),
	);

	const onConfigChange = debounce(async (event) => {
		if (!event.affectsConfiguration(CONFIG_SCOPE)) return;
		const cfg = getConfig();
		if (!cfg.watch) {
			log('配置已修改，但 uiStylePreset.watch=false，跳过自动应用');
			return;
		}
		await context.globalState.update(PAUSED_KEY, false);
		const result = applyPreset(cfg);
		if (result.error) return;
		// 修改设置后统一提示需要重启 VS Code 才会生效（不自动重载，避免打断当前工作）。
		log(`设置已变更，已写入预设文件（changed=${result.changed}）；需要完全退出并重启 VS Code 后生效`);
		void notifyRestart(RESTART_MSG);
	}, 600);
	context.subscriptions.push(onConfigChange, vscode.workspace.onDidChangeConfiguration(onConfigChange));

	if (context.globalState.get(PAUSED_KEY, false)) {
		log('已通过 rollback 暂停自动应用，跳过启动时应用');
		return;
	}
	const started = applyPreset(getConfig());
	// 直接覆盖右侧栏（Secondary Side Bar）的默认可见性设置，让它启动即打开，
	// 不调用 focusAuxiliaryBar 之类的命令（避免抢焦点 / 时机问题）。
	overrideSecondarySideBarVisibility();
	if (started.error) return;
	if (normalizePreset(getConfig().sidebarStyle) !== 'vscode') syncExternalIconCount();
	if (!started.changed) return;
	void notifyRestart('UI Style Preset 已应用预设，请完全退出并重启 VS Code 后生效');
}

function overrideSecondarySideBarVisibility() {
	if (normalizePreset(vscode.workspace.getConfiguration(CONFIG_SCOPE).get('sidebarStyle', 'vscode')) === 'vscode') return;
	const cfg = vscode.workspace.getConfiguration('workbench');
	if (cfg.get('secondarySideBar.defaultVisibility', 'visibleInWorkspace') !== 'visible') {
		void cfg.update('secondarySideBar.defaultVisibility', 'visible', vscode.ConfigurationTarget.Global);
	}
	// 用命令把侧栏打开（侧栏启动时仍是收起态，DOM 注入的骨架屏会在收起态显示，打开后消失）。
	let attempts = 0;
	const tryOpen = () => {
		vscode.commands.executeCommand('workbench.action.focusAuxiliaryBar').then(
			() => {},
			() => { if (++attempts < 50) setTimeout(tryOpen, 100); },
		);
	};
	tryOpen();
}

function normalizeWorkspaceUri(value) {
	const text = String(value);
	try {
		return decodeURIComponent(text).toLowerCase();
	} catch {
		return text.toLowerCase();
	}
}

// 读取右侧栏（Secondary Side Bar）的 tab 数量：从「当前工作区」的 viewContainersWorkspaceState
// 统计 visible 的容器数，用作骨架屏占位块的数量（各工作区的 tab 数不一样，不能取全局最大值）。
// 当前工作区没有记录（空窗口 / 新工作区）时，退回所有工作区的最大值。
function readAuxBarIconCount() {
	try {
		const { DatabaseSync } = require('node:sqlite');
		const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
		const wsRoot = path.join(appData, 'Code', 'User', 'workspaceStorage');
		if (!fs.existsSync(wsRoot)) return 0;
		// 有 .code-workspace 文件（多根 / 工作区文件）时按它匹配，否则按第一个文件夹匹配。
		const wantWorkspace = vscode.workspace.workspaceFile
			? normalizeWorkspaceUri(vscode.workspace.workspaceFile.toString())
			: null;
		const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
		const wantFolder = !wantWorkspace && folder ? normalizeWorkspaceUri(folder.uri.toString()) : null;
		let maxCount = 0;
		for (const dir of fs.readdirSync(wsRoot)) {
			const dbPath = path.join(wsRoot, dir, 'state.vscdb');
			if (!fs.existsSync(dbPath)) continue;
			let isCurrent = false;
			if (wantFolder || wantWorkspace) {
				try {
					const meta = JSON.parse(fs.readFileSync(path.join(wsRoot, dir, 'workspace.json'), 'utf8'));
					if (wantFolder && meta.folder && normalizeWorkspaceUri(meta.folder) === wantFolder) isCurrent = true;
					if (wantWorkspace && meta.workspace && normalizeWorkspaceUri(meta.workspace) === wantWorkspace) isCurrent = true;
				} catch {
					// 没有 workspace.json 或解析失败：当作不是当前工作区。
				}
			}
			try {
				const db = new DatabaseSync(dbPath);
				const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get('workbench.auxiliarybar.viewContainersWorkspaceState');
				db.close();
				if (!row || !row.value) continue;
				const list = JSON.parse(row.value);
				if (!Array.isArray(list)) continue;
				const count = list.filter((c) => c && c.visible).length;
				if (isCurrent) return count;
				if (count > maxCount) maxCount = count;
			} catch {
				// 单个数据库解析失败，跳过。
			}
		}
		return maxCount;
	} catch {
		return 0;
	}
}

function deactivate() {}

module.exports = { activate, deactivate };

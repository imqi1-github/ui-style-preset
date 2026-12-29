'use strict';

const vscode = require('vscode');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createEngine, normalizePreset, setExternalIconCount } = require('./core/patch');

const CONFIG_SCOPE = 'vscodeUiStylePreset';
// 旧版本（扩展叫 UI Style Preset 时）使用的设置前缀，首次启动时迁移到新前缀。
const LEGACY_CONFIG_SCOPE = 'uiStylePreset';
const PAUSED_KEY = 'vscodeUiStylePreset.paused';
// 上次在「是否应用新的样式」提示里选了「暂不」的配置指纹。
const DISMISSED_KEY = 'vscodeUiStylePreset.dismissed';
// 旧设置只需迁移一次，完成后记在这里。
const LEGACY_MIGRATED_KEY = 'vscodeUiStylePreset.legacyMigrated';
const APPLY_AND_RESTART = '应用并重启';
const POSTPONE = '暂不';
const CONFIG_KEYS = ['sidebarStyle', 'font.monospace', 'font.sansSerif', 'webview.stylesheet', 'webview.enable', 'webview.removeCSP', 'watch'];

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
	const output = vscode.window.createOutputChannel('VSCode UI Style Preset');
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

	// 引擎比较文件时用的配置：附带当前工作区的骨架屏占位数量。
	function engineConfig(cfg) {
		return { sidebarStyle: cfg.sidebarStyle, font: cfg.font, webview: cfg.webview, iconCount: readAuxBarIconCount() };
	}

	// 旧版本的设置项是 uiStylePreset.*。首次以新前缀启动时，先删除用户级设置里的旧项，
	// 再把它们的值写到新前缀下（新前缀已有显式设置的项不覆盖），现有用户不用手动迁移。
	// 新值写入失败时把旧值写回去，下次启动再试。
	async function migrateLegacySettings() {
		if (context.globalState.get(LEGACY_MIGRATED_KEY, false)) return;
		const target = vscode.ConfigurationTarget.Global;
		const legacy = vscode.workspace.getConfiguration(LEGACY_CONFIG_SCOPE);
		const current = vscode.workspace.getConfiguration(CONFIG_SCOPE);
		let migrated = 0;
		try {
			for (const key of CONFIG_KEYS) {
				const oldValue = legacy.inspect(key);
				if (!oldValue || oldValue.globalValue === undefined) continue;
				if (current.inspect(key).globalValue !== undefined) {
					await legacy.update(key, undefined, target);
					continue;
				}
				const value = oldValue.globalValue;
				await legacy.update(key, undefined, target);
				try {
					await current.update(key, value, target);
					migrated += 1;
				} catch (error) {
					await legacy.update(key, value, target);
					throw error;
				}
			}
		} catch (error) {
			log(`迁移旧设置失败：${error && error.message ? error.message : error}`);
			return;
		}
		await context.globalState.update(LEGACY_MIGRATED_KEY, true);
		if (migrated) log(`已把 ${migrated} 项旧设置（${LEGACY_CONFIG_SCOPE}.*）迁移到 ${CONFIG_SCOPE}.*`);
	}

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
			const result = engine.apply(engineConfig(cfg));
			log(`apply preset=${cfg.sidebarStyle} changed=${result.changed} files=[${result.changedFiles.join(',')}]`);
			return result;
		} catch (error) {
			log(`apply failed: ${error && error.stack ? error.stack : error}`);
			vscode.window.showErrorMessage(`VSCode UI Style Preset 应用失败：${error.message}`);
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

	// 写入配置对应的样式，并把它记为「用户确认应用过」。
	// 返回是否写入成功（无论文件有没有变化）。
	function applyPresetTrusted(cfg) {
		const result = applyPreset(cfg);
		if (result.error) return false;
		if (normalizePreset(cfg.sidebarStyle) !== 'vscode') syncExternalIconCount();
		engine.markApplied(engine.check(engineConfig(cfg)).configHash);
		return true;
	}

	// 设置变化后不再自动改写安装目录里的文件，只提醒用户；用户确认后才应用并重启。
	// 同一份配置被「暂不」过就不再弹，直到配置再次变化。
	let promptBusy = false;
	let dismissedKey = context.globalState.get(DISMISSED_KEY, '') || null;

	async function promptForConfigChange(cfg) {
		const key = engine.check(engineConfig(cfg)).configHash;
		if (promptBusy || dismissedKey === key) return;
		promptBusy = true;
		try {
			const choice = await vscode.window.showInformationMessage(
				'VSCode UI Style Preset：设置已修改，是否应用新的样式？',
				APPLY_AND_RESTART,
				POSTPONE,
			);
			if (choice === APPLY_AND_RESTART) {
				dismissedKey = null;
				await context.globalState.update(DISMISSED_KEY, '');
				await context.globalState.update(PAUSED_KEY, false);
				if (applyPresetTrusted(cfg)) relaunchVsCode();
			} else if (choice === POSTPONE) {
				dismissedKey = key;
				await context.globalState.update(DISMISSED_KEY, key);
			}
		} finally {
			promptBusy = false;
		}
	}

	context.subscriptions.push(
		vscode.commands.registerCommand('vscodeUiStylePreset.apply', async () => {
			await context.globalState.update(PAUSED_KEY, false);
			const cfg = getConfig();
			const check = engine.check(engineConfig(cfg));
			if (!applyPresetTrusted(cfg)) return;
			if (check.upToDate) {
				vscode.window.showInformationMessage(`当前预设 "${cfg.sidebarStyle}" 已应用，无需重新加载`);
				return;
			}
			void notifyRestart('UI 风格预设已应用，请完全退出并重启 VS Code 后生效');
		}),
		vscode.commands.registerCommand('vscodeUiStylePreset.rollback', async () => {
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
				vscode.window.showErrorMessage(`VSCode UI Style Preset 还原失败：${error.message}`);
				return;
			}
			void notifyRestart('已移除 UI 风格预设，请完全退出并重启 VS Code 后生效');
		}),
	);

	// 监听设置变化：只提示，不自动应用（用户确认后才写入文件并重启）。
	const onConfigChange = debounce(async (event) => {
		if (!event.affectsConfiguration(CONFIG_SCOPE)) return;
		const cfg = getConfig();
		if (!cfg.watch) {
			log('配置已修改，但自动提示已关闭（watch=false），跳过提示');
			return;
		}
		// 只在「配置和磁盘上的样式不一致」且「不是已确认过的配置」时提示。
		const check = engine.check(engineConfig(cfg));
		if (!check.upToDate && !check.previouslyApplied) {
			void promptForConfigChange(cfg);
		} else if (check.iconCountStale) {
			// 只差骨架屏占位数量：静默同步，不提示。
			syncExternalIconCount();
		}
	}, 600);
	context.subscriptions.push(onConfigChange, vscode.workspace.onDidChangeConfiguration(onConfigChange));

	if (context.globalState.get(PAUSED_KEY, false)) {
		log('已通过 rollback 暂停自动应用，跳过启动时应用');
		return;
	}
	// 先迁移旧设置，再按迁移后的配置判断；迁移期间触发的配置变更由上面的监听处理。
	migrateLegacySettings().then(() => {
		const cfg = getConfig();
		const check = engine.check(engineConfig(cfg));
		// 启动时只有一种情况会自动写安装目录里的文件：当前配置是用户以前确认应用过的
		// （例如 VS Code 更新后补丁丢失），这时静默恢复。其余情况（新装、或上次改了设置
		// 但选了「暂不」）只提示，不自动应用。
		if (!check.upToDate && check.previouslyApplied) {
			const started = applyPreset(cfg);
			if (!started.error && started.changed) {
				log(`启动时恢复用户已确认的配置 files=[${started.changedFiles.join(',')}]`);
				void notifyRestart('VSCode UI Style Preset 已恢复之前应用的样式，请完全退出并重启 VS Code 后生效');
			}
		} else if (!check.upToDate) {
			// 未确认的配置：不写文件。上次已经选过「暂不」的配置不再提示，想应用时用
			// 命令面板里的「应用当前预设」。
			const dismissed = context.globalState.get(DISMISSED_KEY, '') === check.configHash;
			log(`当前配置尚未应用（stale=[${check.staleFiles.join(',')}]）${dismissed ? '，用户已选择暂不' : '，等待用户确认'}`);
			if (!dismissed) void promptForConfigChange(cfg);
		}
		// 右侧栏的可见性设置和打开动作与是否写入文件无关，只要当前配置启用了预设就处理。
		if (normalizePreset(cfg.sidebarStyle) !== 'vscode') overrideSecondarySideBarVisibility();
	});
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

'use strict';

const vscode = require('vscode');
const os = require('node:os');
const path = require('node:path');
const { createEngine, normalizePreset } = require('./core/patch');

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
			reloadWithoutPrompting: cfg.get('reloadWithoutPrompting', false),
		};
	}

	async function promptReload(message, silent) {
		if (silent) {
			await vscode.commands.executeCommand('workbench.action.reloadWindow');
			return;
		}
		const choice = await vscode.window.showInformationMessage(message, '重新加载窗口', '稍后');
		if (choice === '重新加载窗口') {
			await vscode.commands.executeCommand('workbench.action.reloadWindow');
		}
	}

	function applyPreset(cfg) {
		try {
			const result = engine.apply({
				sidebarStyle: cfg.sidebarStyle,
				font: cfg.font,
				webview: cfg.webview,
			});
			log(`apply preset=${cfg.sidebarStyle} changed=${result.changed} files=[${result.changedFiles.join(',')}]`);
			return result;
		} catch (error) {
			log(`apply failed: ${error && error.stack ? error.stack : error}`);
			vscode.window.showErrorMessage(`UI Style Preset 应用失败：${error.message}`);
			return { changed: false, changedFiles: [], error: true };
		}
	}

	context.subscriptions.push(
		vscode.commands.registerCommand('uiStylePreset.apply', async () => {
			await context.globalState.update(PAUSED_KEY, false);
			const cfg = getConfig();
			const result = applyPreset(cfg);
			if (result.error) return;
			if (!result.changed) {
				vscode.window.showInformationMessage(`当前预设 "${cfg.sidebarStyle}" 已应用，无需重新加载`);
				return;
			}
			await promptReload('UI 风格预设已应用，重新加载窗口后生效', cfg.reloadWithoutPrompting);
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
			await promptReload('已移除 UI 风格预设，重新加载窗口还原', getConfig().reloadWithoutPrompting);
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
		if (result.error || !result.changed) return;
		await promptReload('UI 风格预设已更新，重新加载窗口后生效', cfg.reloadWithoutPrompting);
	}, 600);
	context.subscriptions.push(onConfigChange, vscode.workspace.onDidChangeConfiguration(onConfigChange));

	if (context.globalState.get(PAUSED_KEY, false)) {
		log('已通过 rollback 暂停自动应用，跳过启动时应用');
		return;
	}
	const started = applyPreset(getConfig());
	if (started.error || !started.changed) return;
	void promptReload('检测到 UI 风格预设需要应用，重新加载窗口后生效', getConfig().reloadWithoutPrompting);
}

function deactivate() {}

module.exports = { activate, deactivate };

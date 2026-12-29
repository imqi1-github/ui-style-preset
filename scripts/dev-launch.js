#!/usr/bin/env node
'use strict';
/**
 * 一键构建扩展，并启动一个应用了该扩展的「隔离」VS Code 实例，方便调试。
 *
 * 用法（在项目根目录 A:\vscode-ui-style-preset 下执行）：
 *   node scripts/dev-launch.js
 *   node scripts/dev-launch.js --port 9229          # 额外开启远程调试端口
 *   node scripts/dev-launch.js --folder "D:/xxx"    # 打开指定文件夹（默认打开本项目）
 *
 * 做了什么：
 *   1. 构建 VSIX（dist/<publisher>.<name>-<version>.vsix）
 *   2. 清空并重建 .vscode-debug/{profile,extensions}
 *   3. 把构建出的扩展目录装进隔离的 extensions 目录
 *   4. 往隔离 profile 写入 vscodeUiStylePreset.sidebarStyle = jetbrains
 *   5. 用 --user-data-dir / --extensions-dir 启动隔离实例（不碰你的主环境）
 *
 * 启动后：扩展会在窗口里自动应用预设，弹出提示时点「重启」即可看到样式。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DEBUG_DIR = path.join(ROOT, '.vscode-debug');
const PROFILE_DIR = path.join(DEBUG_DIR, 'profile');
const EXT_DIR = path.join(DEBUG_DIR, 'extensions');

function log(msg) {
	console.log(`[dev-launch] ${msg}`);
}

function copyDir(src, dest) {
	fs.mkdirSync(dest, { recursive: true });
	for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
		const s = path.join(src, entry.name);
		const d = path.join(dest, entry.name);
		if (entry.isDirectory()) copyDir(s, d);
		else fs.copyFileSync(s, d);
	}
}

function findCodeExe() {
	const localAppData =
		process.env.LOCALAPPDATA ||
		path.join(process.env.USERPROFILE || process.env.HOME || '', 'AppData', 'Local');
	const candidates = [
		path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
		path.join(localAppData, 'Programs', 'Microsoft VS Code Insiders', 'Code - Insiders.exe'),
		'C:/Program Files/Microsoft VS Code/Code.exe',
		'C:/Program Files/Microsoft VS Code Insiders/Code - Insiders.exe',
	];
	for (const c of candidates) {
		if (fs.existsSync(c)) return c;
	}
	// 兜底：通过 code CLI 反查
	try {
		const r = spawnSync('where', ['code'], { encoding: 'utf8' });
		const first = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
		if (first) return first;
	} catch {
		/* ignore */
	}
	throw new Error('未找到 VS Code（Code.exe）。请把 Code.exe 的路径直接写进本脚本的 CODE_EXE 常量。');
}

function parseArgs(argv) {
	const opts = { port: 0, folder: ROOT };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--port' && argv[i + 1]) opts.port = Number(argv[i + 1]);
		else if (argv[i] === '--folder' && argv[i + 1]) opts.folder = path.resolve(argv[i + 1]);
	}
	return opts;
}

function main() {
	const opts = parseArgs(process.argv.slice(2));

	// 1. 构建
	log('构建扩展...');
	const build = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-vsix.js')], {
		cwd: ROOT,
		stdio: 'inherit',
	});
	if (build.status !== 0) {
		console.error('[dev-launch] 构建失败');
		process.exit(build.status ?? 1);
	}

	const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
	const extName = `${pkg.publisher}.${pkg.name}-${pkg.version}`;
	const builtExt = path.join(ROOT, 'dist', extName);
	if (!fs.existsSync(builtExt)) {
		console.error(`[dev-launch] 未找到构建产物: ${builtExt}`);
		process.exit(1);
	}

	// 2. 重建隔离目录
	log('重建隔离目录 .vscode-debug/ ...');
	fs.rmSync(DEBUG_DIR, { recursive: true, force: true });
	fs.mkdirSync(PROFILE_DIR, { recursive: true });
	fs.mkdirSync(EXT_DIR, { recursive: true });

	// 3. 安装扩展到隔离扩展目录
	copyDir(builtExt, path.join(EXT_DIR, extName));
	log(`已安装扩展: ${extName}`);

	// 4. 写入隔离用户设置（启用 jetbrains 预设）
	const userSettingsDir = path.join(PROFILE_DIR, 'User');
	fs.mkdirSync(userSettingsDir, { recursive: true });
	fs.writeFileSync(
		path.join(userSettingsDir, 'settings.json'),
		JSON.stringify({ 'vscodeUiStylePreset.sidebarStyle': 'jetbrains' }, null, '\t'),
	);
	log('已写入隔离设置: vscodeUiStylePreset.sidebarStyle = jetbrains');

	// 5. 启动隔离实例
	const codeExe = findCodeExe();
	const args = [
		`--user-data-dir=${PROFILE_DIR}`,
		`--extensions-dir=${EXT_DIR}`,
		'--no-sandbox',
		'--disable-workspace-trust',
		'--new-window',
	];
	if (opts.port) args.push(`--remote-debugging-port=${opts.port}`);
	args.push(opts.folder);

	log(`启动隔离实例: ${codeExe} ${args.join(' ')}`);
	const child = spawn(codeExe, args, { detached: true, stdio: 'ignore' });
	child.unref();
	log('已启动。窗口弹出后，按扩展提示点「重启」即可看到样式。');
}

try {
	main();
} catch (error) {
	console.error(`[dev-launch] ${error.message}`);
	process.exit(1);
}

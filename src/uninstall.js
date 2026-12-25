'use strict';

// Runs via "vscode:uninstall": restore every file this extension backed up.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEngine } = require('./core/patch');

try {
	const stateDir = path.join(os.homedir(), '.vscode-ui-style-preset');
	const stateFile = path.join(stateDir, 'state.json');
	if (!fs.existsSync(stateFile)) process.exit(0);
	const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
	if (!state || !state.appRoot) process.exit(0);
	const engine = createEngine({
		appRoot: state.appRoot,
		stateDir,
		presetDir: path.join(__dirname, '..', 'presets'),
	});
	engine.rollback();
} catch {
	// Best-effort cleanup on uninstall; never block uninstallation.
}

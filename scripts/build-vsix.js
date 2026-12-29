#!/usr/bin/env node
'use strict';
/**
 * Build the VSIX package for the vscode-ui-style-preset extension.
 * Zero dependencies; reuses the tiny ZIP writer from src/core/zip.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createZip } = require('../src/core/zip');

const ROOT = path.resolve(__dirname, '..');
const COPY_ITEMS = ['src', 'presets', 'res', 'package.json', 'README.md', 'CHANGELOG.md', 'LICENSE'];

function listFiles(dir, base = dir, out = []) {
	for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
		const abs = path.join(dir, dirent.name);
		if (dirent.isDirectory()) listFiles(abs, base, out);
		else out.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
	}
	return out;
}

function xmlEscape(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function manifest(pkg) {
	const engine = (pkg.engines && pkg.engines.vscode) || '*';
	return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
	<Metadata>
		<Identity Language="en-US" Id="${xmlEscape(pkg.name)}" Version="${xmlEscape(pkg.version)}" Publisher="${xmlEscape(pkg.publisher)}" />
		<DisplayName>${xmlEscape(pkg.displayName || pkg.name)}</DisplayName>
		<Description xml:space="preserve">${xmlEscape(pkg.description || '')}</Description>
		<Tags>${xmlEscape((pkg.keywords || []).join(','))}</Tags>
		<Categories>${xmlEscape((pkg.categories || []).join(','))}</Categories>
		<GalleryFlags>Public</GalleryFlags>
		<Properties>
			<Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xmlEscape(engine)}" />
			<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui" />
			<Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true" />
		</Properties>
	</Metadata>
	<Installation>
		<InstallationTarget Id="Microsoft.VisualStudio.Code"/>
	</Installation>
	<Dependencies/>
	<Assets>
		<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
	</Assets>
</PackageManifest>
`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
	<Default Extension=".json" ContentType="application/json"/>
	<Default Extension=".js" ContentType="application/javascript"/>
	<Default Extension=".css" ContentType="text/css"/>
	<Default Extension=".md" ContentType="text/markdown"/>
	<Default Extension=".txt" ContentType="text/plain"/>
	<Default Extension=".png" ContentType="image/png"/>
	<Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
`;

function main() {
	const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
	const distDir = path.join(ROOT, 'dist');
	const extDir = path.join(distDir, `${pkg.publisher}.${pkg.name}-${pkg.version}`);
	const vsixFile = path.join(distDir, `${pkg.publisher}.${pkg.name}-${pkg.version}.vsix`);

	fs.rmSync(extDir, { recursive: true, force: true });
	fs.mkdirSync(extDir, { recursive: true });

	const entries = [
		{ path: 'extension.vsixmanifest', content: manifest(pkg) },
		{ path: '[Content_Types].xml', content: CONTENT_TYPES },
	];
	for (const item of COPY_ITEMS) {
		const src = path.join(ROOT, item);
		if (!fs.existsSync(src)) continue;
		const stat = fs.statSync(src);
		if (stat.isDirectory()) {
			for (const f of listFiles(src)) {
				const out = path.join(extDir, item, f.rel);
				fs.mkdirSync(path.dirname(out), { recursive: true });
				fs.copyFileSync(f.abs, out);
				entries.push({ path: `extension/${item}/${f.rel}`, content: fs.readFileSync(f.abs) });
			}
		} else {
			fs.mkdirSync(path.dirname(path.join(extDir, item)), { recursive: true });
			fs.copyFileSync(src, path.join(extDir, item));
			entries.push({ path: `extension/${item}`, content: fs.readFileSync(src) });
		}
	}

	fs.mkdirSync(distDir, { recursive: true });
	fs.writeFileSync(vsixFile, createZip(entries));
	console.log(`VSIX: ${vsixFile} (${(fs.statSync(vsixFile).size / 1024).toFixed(1)} KB, ${entries.length} entries)`);
}

try {
	main();
} catch (error) {
	console.error(`构建失败: ${error.message}`);
	process.exit(1);
}

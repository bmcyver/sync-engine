import UnoCSS from '@unocss/postcss';
import postcssMergeRules from 'postcss-merge-rules';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';
import solidBuild from '../../scripts/solid-build.ts';

const buildingPlugin = process.env.BUILD === 'plugin';
const dtsPass = process.env.PASS === 'dts';
const sdkEntry = fileURLToPath(new URL('./src/sdk/index.ts', import.meta.url));

const sharedConfig = defineConfig({
	deps: { neverBundle: ['obsidian'], onlyBundle: false },
	minify: true,
	outExtensions: () => ({ dts: '.spec.d.ts', js: '.js' }),
});

const pluginConfig = defineConfig({
	...sharedConfig,
	clean: process.env.MODE !== 'dev',
	copy: [{ from: '../../manifest.json', to: '../../dist' }],
	css: {
		fileName: 'styles.css',
		minify: true,
		postcss: { plugins: [UnoCSS(), postcssMergeRules()] },
		transformer: 'postcss',
	},
	dts: false,
	entry: { main: 'src/index.ts' },
	format: 'cjs',
	inputOptions: {
		platform: 'browser',
		resolve: {
			alias: { '@hesprs/sync-engine-sdk': sdkEntry },
			aliasFields: [['browser']],
			conditionNames: ['browser'],
			mainFields: ['browser', 'module', 'main'],
		},
	},
	outDir: '../../dist',
	outputOptions: { codeSplitting: false },
	// Fixes SolidJS cannot attach eventListeners to elements existing on another window
	plugins: [solidBuild()],
	target: 'chrome150',
	treeshake: { manualPureFunctions: ['Mutex'] }, // Removes the dead Mutexes in hash-wasm
});

const sdkConfig = defineConfig({
	...sharedConfig,
	clean: dtsPass,
	dts: dtsPass ? { eager: true } : false,
	entry: {
		dev: 'src/sdk/dev.ts',
		index: 'src/sdk/index.ts',
		'tsdown-plugin': 'src/sdk/tsdown-plugin.ts',
	},
	unbundle: !dtsPass,
});

export default buildingPlugin ? pluginConfig : sdkConfig;

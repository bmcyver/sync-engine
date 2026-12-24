import { createRequire } from 'node:module';
import type { Rolldown } from 'tsdown';

const require = createRequire(import.meta.url);
const { transformAsync } = require('@babel/core');
const solid = require('babel-preset-solid');

export default function solidBuild(): Rolldown.Plugin {
	return {
		name: 'solid-build',
		options(options) {
			options.transform ??= { jsx: 'preserve' };
		},
		transform: {
			order: 'pre',
			async handler(source, id) {
				if (id.includes('\0')) return null;
				const filename = id.replace(/\?.*$/, '');
				if (!/\.[mc]?[tj]sx$/i.test(filename)) return null;
				const { code, map } = await transformAsync(source, {
					root: process.cwd(),
					filename,
					sourceFileName: filename,
					presets: [
						[solid, { generate: 'dom', hydratable: false, delegateEvents: false }],
					],
					plugins: [],
					ast: false,
					sourceMaps: true,
					configFile: false,
					babelrc: false,
					parserOpts: {
						plugins: /\.[mc]?tsx$/i.test(filename) ? ['jsx', 'typescript'] : ['jsx'],
					},
				});
				return { code, map };
			},
		},
	};
}

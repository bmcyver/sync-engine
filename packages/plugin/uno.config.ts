import { defineConfig, presetWind4 } from 'unocss';

export default defineConfig({
	content: {
		filesystem: [
			'src/**/*.{html,js,ts,jsx,tsx,vue,svelte,astro}',
			'../attachment-offload/src/**/*.ts',
		],
	},
	presets: [presetWind4({ prefix: 'se-', preflights: { reset: false } })],
});

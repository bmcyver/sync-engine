import type { Hook } from 'synthkernel';
import { render } from 'solid-js/web';
import type { AugmentedModuleMeta } from '@/modules/Extensibility';
import type { Translate } from '@/modules/I18n';
import App from './App';

export type PendingAction = 'disable' | 'enable';

export type ModuleManagementTranslations = {
	disableModule: string;
	bundled: string;
	enableModule: string;
	installed: string;
	loadingModules: string;
	noInstalledModulesFound: string;
	noMatchingModulesFound: string;
	noModulesAvailable: string;
	openReadme: string;
};

export type ModuleManagementHooks = {
	onQuery: Hook<[string]>;
};

export type ModuleManagementContext = {
	listModules: () => Promise<Array<AugmentedModuleMeta>>;
	discoveredModules: Map<string, AugmentedModuleMeta>;
	loadedModules: Map<string, unknown>;
	enableModule: (id: string) => Promise<void>;
	disableModule: (id: string) => void;
	translate: Translate<ModuleManagementTranslations>;
};

export function mountModuleManagementList(
	el: Element,
	ctx: ModuleManagementContext,
	hooks: ModuleManagementHooks,
) {
	let isUnmounted = false;
	const unmount = render(() => App({ ctx, hooks, isUnmounted: () => isUnmounted }), el);
	return () => {
		isUnmounted = true;
		unmount();
	};
}

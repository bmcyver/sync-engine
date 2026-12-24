import type { Context, Events, Translations } from '@';
import type { App } from 'obsidian';
import type { IndexedDBDatabase, IndexedDBStore, StoreOperation } from 'uni-kv';
import { fnv1a } from '@repo/shared/crypto';
import { Notice } from 'obsidian';
import { ref } from 'synthkernel';
import { describeError, toError } from '@repo/shared/error';
import type { General } from '@/types';
import { BUNDLED_SOURCE, bundledModules } from '@/bundled-modules';
import type { Dispatch, On } from './EventBus';
import type { Snippet, Translate } from './I18n';

export type ModuleInstance = {
	moduleSettings: Record<string, unknown>;
	loadSettings?: (settings: Record<string, unknown>) => void;
	dispose?: () => void;
	start?: () => void;
};
export type ModuleCtor = new (ctx: object) => ModuleInstance;

export type ModuleMeta = {
	id: string;
	name: string;
	version: string;
	description: string;
	main: string;
	icon?: string;
	minPluginVersion?: string;
	readme?: string;
	integrity: string;
};
export type AugmentedModuleMeta = ModuleMeta & {
	enabled: boolean;
	source: string;
	icon: string;
};

export { BUNDLED_SOURCE };

export default class Extensibility {
	private readonly isUpdating = ref(false);
	private readonly discoveredModules = new Map<string, AugmentedModuleMeta>();
	private readonly loadedModules = new Map<string, ModuleCtor>();
	private readonly unsubscribeSettings;
	private readonly moduleStore: IndexedDBStore<AugmentedModuleMeta>;

	declare readonly settings: { modules: Record<string, Record<string, unknown>> };
	declare readonly i18n: { failedToLoadModule: Snippet<string> };
	declare readonly events: { moduleLoaded: AugmentedModuleMeta; moduleUnloaded: string };

	constructor(
		private readonly ctx: {
			app: App;
			__addModule__: Context['__addModule__'];
			__getModule__: Context['__getModule__'];
			dispatch: Dispatch<Events>;
			on: On<Events>;
			translate: Translate<Translations>;
			allModules: Set<General>;
			disposed: boolean;
			saveSettings: () => Promise<void>;
			indexedDB: IndexedDBDatabase<Record<string, AugmentedModuleMeta>>;
		},
	) {
		this.moduleStore = ctx.indexedDB.getStore(`modules-${fnv1a(ctx.app.vault.getName())}`);
		this.unsubscribeSettings = ctx.on('settingsLoaded', () => {
			for (const [id, ctor] of this.loadedModules)
				this.wireModuleSettings(id, ctx.__getModule__(ctor as never));
		});
	}

	private readonly loadAllModules = async () => {
		// Only compile-time bundled constructors may be loaded. Ignore legacy external modules.
		const recordedModules = new Map(await this.moduleStore.entries());
		if (this.ctx.disposed) return;

		const storeOperations: Array<StoreOperation<AugmentedModuleMeta>> = [];
		const loadOperations: Array<Promise<void>> = [];
		for (const [id, { meta }] of bundledModules) {
			const recorded = recordedModules.get(id);
			const bundledMeta: AugmentedModuleMeta = {
				...meta,
				enabled: recorded?.enabled ?? true,
				icon: meta.icon ?? 'package-check',
				source: BUNDLED_SOURCE,
			};
			this.discoveredModules.set(id, bundledMeta);
			storeOperations.push({ key: id, type: 'set', value: bundledMeta });
			if (bundledMeta.enabled) loadOperations.push(this.loadModule(bundledMeta, true));
		}

		await Promise.all([this.moduleStore.batch(storeOperations), ...loadOperations]);
	};

	private readonly loadModule = async (meta: AugmentedModuleMeta, start = false) => {
		const { id, name, enabled } = meta;
		if (this.ctx.disposed || this.loadedModules.has(id)) return;
		const { dispatch, translate, __addModule__, __getModule__, allModules } = this.ctx;
		try {
			const bundled = bundledModules.get(id);
			if (!bundled) throw new Error(`Module \`${id}\` is not bundled.`);
			const ctor = bundled.ctor;
			__addModule__(ctor);
			const instance: ModuleInstance = __getModule__(ctor as never);
			this.wireModuleSettings(id, instance);
			if (start) instance.start?.();
			allModules.add(ctor);
			this.loadedModules.set(id, ctor);
			dispatch('moduleLoaded', meta);
		} catch (error) {
			if (enabled) {
				const discoveredMeta = this.discoveredModules.get(id);
				if (discoveredMeta)
					void this.moduleStore.set(
						id,
						Object.assign(discoveredMeta, { enabled: false }),
					);
			}
			const parsedError = toError(error);
			new Notice(`${translate('failedToLoadModule', name)}: ${parsedError.message}`);
			dispatch('errorGeneral', describeError(parsedError, `Module \`${id}\` failed to load`));
		}
	};

	private readonly wireModuleSettings = (id: string, instance: ModuleInstance) => {
		const { modules } = this.settings;
		const saved = modules[id];
		if (saved) {
			if (instance.loadSettings) instance.loadSettings(saved);
			else Object.assign(instance.moduleSettings, saved);
		}
		modules[id] = instance.moduleSettings;
	};

	private readonly unloadModule = (id: string) => {
		const ctor = this.loadedModules.get(id);
		if (!ctor) return;
		const { __getModule__, dispatch, allModules } = this.ctx;
		const instance: ModuleInstance = __getModule__(ctor as never);
		instance.dispose?.();
		this.loadedModules.delete(id);
		allModules.delete(ctor);
		dispatch('moduleUnloaded', id);
	};

	private readonly listModules = async () => [...this.discoveredModules.values()];

	private readonly enableModule = async (id: string) => {
		const meta = this.discoveredModules.get(id);
		if (!bundledModules.has(id) || !meta || meta.enabled) return;
		await this.moduleStore.set(id, Object.assign(meta, { enabled: true }));
		await this.loadModule(meta, true);
	};

	private readonly disableModule = (id: string) => {
		const meta = this.discoveredModules.get(id);
		if (!bundledModules.has(id) || !meta || !meta.enabled) return;
		this.unloadModule(id);
		void this.moduleStore.set(id, Object.assign(meta, { enabled: false }));
	};

	readonly dispose = () => {
		this.unsubscribeSettings();
		this.loadedModules.clear();
	};

	readonly root = {
		disableModule: this.disableModule,
		discoveredModules: this.discoveredModules,
		enableModule: this.enableModule,
		isUpdating: this.isUpdating,
		listModules: this.listModules,
		loadAllModules: this.loadAllModules,
		loadModule: this.loadModule,
		loadedModules: this.loadedModules,
		unloadModule: this.unloadModule,
	};
}

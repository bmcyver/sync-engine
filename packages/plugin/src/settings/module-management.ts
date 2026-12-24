import { SearchComponent, SettingPage } from 'obsidian';
import { hook } from 'synthkernel';
import type {
	ModuleManagementContext,
	ModuleManagementTranslations,
} from '@/components/module-management';
import type { Translate } from '@/modules/I18n';
import { mountModuleManagementList } from '@/components/module-management';

export type ModulesTranslations = ModuleManagementTranslations & {
	searchModules: string;
	moduleManagement: string;
	moduleManagementDescription: string;
};

export default class ModuleManagement extends SettingPage {
	private readonly cleanup: Array<() => void> = [];

	constructor(
		private readonly ctx: ModuleManagementContext & {
			translate: Translate<ModulesTranslations>;
		},
	) {
		super();
		this.title = ctx.translate('moduleManagement');
	}

	display() {
		const { containerEl, ctx } = this;
		containerEl.createEl('p', { text: ctx.translate('moduleManagementDescription') });
		const searchEl = containerEl.createDiv('se-flex se-min-w-0 se-mb-3');
		const listEl = containerEl.createDiv('se-min-h-0 se-overflow-y-auto');
		const onQuery = hook<[string]>();
		const search = new SearchComponent(searchEl)
			.setPlaceholder(ctx.translate('searchModules'))
			.onChange(onQuery);
		search.inputEl.addClass('se-w-full');
		search.inputEl.spellcheck = false;
		this.cleanup.push(mountModuleManagementList(listEl, ctx, { onQuery }), () =>
			onQuery.clear(),
		);
	}

	hide() {
		const cleanup = this.cleanup.splice(0);
		const elements = [...this.containerEl.children];
		window.setTimeout(() => {
			cleanup.forEach((fn) => fn());
			elements.forEach((element) => element.remove());
		}, 200); // Obsidian has 200ms animation
	}
}

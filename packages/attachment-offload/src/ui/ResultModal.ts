import { Modal, Setting, setIcon, setTooltip } from 'obsidian';
import type { App } from 'obsidian';
import type { Translate } from '@hesprs/sync-engine-sdk';
import type { AttachmentOffloadTranslations } from '../i18n';
import type { OperationResult } from '../operations';

export default class ResultModal extends Modal {
	constructor(
		app: App,
		private readonly summary: string,
		private readonly result: OperationResult,
		private readonly translate: Translate<AttachmentOffloadTranslations>,
	) {
		super(app);
	}

	onOpen() {
		this.setTitle(this.translate('attachmentOffloadResultTitle'));
		this.contentEl.createEl('p', { cls: 'se-whitespace-pre-line', text: this.summary });
		renderResultDetails(
			this.contentEl.createDiv('se-max-h-50vh se-overflow-y-auto'),
			this.result,
			this.translate,
		);
		new Setting(this.contentEl).addButton((button) =>
			button
				.setButtonText(this.translate('attachmentOffloadClose'))
				.setCta()
				.onClick(() => this.close()),
		);
	}

	onClose() {
		this.contentEl.empty();
	}
}

export function renderResultDetails(
	list: HTMLElement,
	result: OperationResult,
	translate: Translate<AttachmentOffloadTranslations>,
) {
	for (const [details, failed] of [
		[result.skipped, false],
		[result.failures, true],
	] as const) {
		const label = translate(failed ? 'attachmentOffloadFailed' : 'attachmentOffloadSkipped');
		for (const detail of details) {
			const row = list.createDiv(
				'se-flex se-min-h-6 se-items-center se-gap-1 se-py-1 se-px-1 se-text-[length:var(--font-ui-small)] se-leading-[--line-height-tight] se-[overflow-wrap:anywhere]',
			);
			row.createSpan({
				cls: failed ? 'se-text-[--text-error]' : 'se-text-[--text-muted]',
				text: detail,
			});
			const icon = row.createSpan('se-ml-auto se-shrink-0 se-[--icon-size:var(--icon-xs)]');
			icon.addClass(failed ? 'se-text-[--color-red]' : 'se-text-[--text-faint]');
			setIcon(icon, failed ? 'x' : 'minus');
			setTooltip(icon, label);
		}
	}
}

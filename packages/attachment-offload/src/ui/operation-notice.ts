import { ButtonComponent, Notice, setIcon, setTooltip } from 'obsidian';
import ResultModal from './ResultModal';
import type { App } from 'obsidian';
import type { Progress, Translate } from '@hesprs/sync-engine-sdk';
import type { AttachmentOffloadTranslations } from '../i18n';
import type { OperationKind, OperationResult } from '../operations';

export default class OperationNotice {
	private progress?: {
		label: HTMLElement;
		count: HTMLElement;
		current: HTMLElement;
	};
	private notice?: Notice;
	private resultModal?: ResultModal;

	constructor(
		private readonly app: App,
		private readonly translate: Translate<AttachmentOffloadTranslations>,
	) {}

	showProgress(message: string, value: Progress | undefined, cancel: () => void) {
		if (!this.progress) {
			const fragment = createFragment();
			const row = fragment.createDiv('se-flex se-items-center se-gap-2 se-tabular-nums');
			setIcon(row.createSpan('se-animate-spin se-shrink-0'), 'refresh-cw');
			const label = row.createSpan('se-grow');
			const count = row.createSpan('se-shrink-0');
			const stop = row.createEl('button', {
				cls: 'clickable-icon nav-action-button se-text-[--text-error]!',
			});
			setIcon(stop, 'x');
			setTooltip(stop, this.translate('attachmentOffloadCancelOperation'));
			stop.addEventListener('click', (event) => {
				event.stopPropagation();
				stop.disabled = true;
				cancel();
			});
			const current = fragment.createDiv(
				'se-truncate se-text-[length:var(--font-ui-smaller)] se-text-[--text-muted]',
			);
			this.progress = { count, current, label };
			this.notice = new Notice(fragment, 0);
		}
		const { label, count, current } = this.progress;
		current.hidden = !value?.current;
		current.setText(value?.current ?? '');
		label.setText(message);
		count.setText(value ? `${value.completed}/${value.total}` : '');
	}

	summary(kind: OperationKind, result: OperationResult) {
		const labels = {
			deleteLocal: ['attachmentOffloadDeleted', 'attachmentOffloadNoUnused'],
			deleteRemote: ['attachmentOffloadRemoteDeleted', 'attachmentOffloadNoRemote'],
			restore: ['attachmentOffloadDone', 'attachmentOffloadNoRestore'],
			sync: ['attachmentOffloadSyncDone', 'attachmentOffloadSyncEmpty'],
			upload: ['attachmentOffloadDone', 'attachmentOffloadNoUpload'],
		} as const;
		const [done, empty] = labels[kind];
		const summary: Array<string> = [];
		if (kind === 'sync' && result.counts)
			for (const action of ['upload', 'deleteLocal', 'deleteRemote'] as const) {
				const count = result.counts[action];
				if (count) summary.push(`${this.translate(labels[action][0])}: ${count}`);
			}
		else if (result.completed || result.failures.length || result.skipped.length)
			summary.push(`${this.translate(done)}: ${result.completed}`);
		else if (!result.cancelled) summary.push(this.translate(empty));
		if (result.cancelled) summary.push(this.translate('attachmentOffloadCancelled'));
		if (result.skipped.length)
			summary.push(`${this.translate('attachmentOffloadSkipped')}: ${result.skipped.length}`);
		if (result.failures.length)
			summary.push(`${this.translate('attachmentOffloadFailed')}: ${result.failures.length}`);
		return summary.join(' · ');
	}

	showOutcome(message: string, result: OperationResult) {
		const fragment = createFragment();
		const row = fragment.createDiv('se-flex se-items-center se-gap-2');
		const icon = row.createSpan('se-shrink-0');
		if (result.failures.length) {
			setIcon(icon, 'circle-x');
			icon.addClass('se-text-[--color-red]');
		} else if (result.cancelled) setIcon(icon, 'circle-slash');
		else {
			setIcon(icon, 'circle-check');
			if (result.completed) icon.addClass('se-text-[--color-green]');
		}
		row.createDiv({ cls: 'se-whitespace-pre-line', text: message });
		if (!result.skipped.length && !result.failures.length) {
			new Notice(fragment);
			return;
		}
		new ButtonComponent(fragment.createDiv())
			.setButtonText(this.translate('attachmentOffloadDetails'))
			.onClick(() => {
				this.dispose();
				this.resultModal = new ResultModal(this.app, message, result, this.translate);
				this.resultModal.open();
			});
		this.notice = new Notice(fragment, 0);
	}

	dispose() {
		this.notice?.hide();
		this.notice = undefined;
		this.progress = undefined;
		this.resultModal?.close();
		this.resultModal = undefined;
	}
}

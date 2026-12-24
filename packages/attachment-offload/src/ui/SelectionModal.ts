import { Modal, setIcon, setTooltip } from 'obsidian';
import { mountFileSelection } from '../../../plugin/src/components/file-tree';
import type { SyncPanel } from '../../../plugin/src/components/file-tree';
import type { App } from 'obsidian';
import type { Translate, Translations, SyncStats } from '@hesprs/sync-engine-sdk';
import type { AttachmentOffloadTranslations } from '../i18n';
import type { OperationKind, Action, Group, Selection } from '../operations';

export type SelectionTranslations = AttachmentOffloadTranslations & Translations;
export type SelectionPanel = {
	element: HTMLElement;
	sync: SyncStats;
	update: (panel: SyncPanel) => void;
};

const labels = {
	deleteLocal: {
		action: 'attachmentOffloadTrashSelected',
		operation: 'removeLocal',
		title: 'attachmentOffloadDeleteTitle',
	},
	deleteRemote: {
		action: 'attachmentOffloadRemoteDelete',
		operation: 'removeRemote',
		title: 'attachmentOffloadRemoteTitle',
	},
	restore: {
		action: 'attachmentOffloadDownloadSelected',
		operation: 'download',
		title: 'attachmentOffloadRestoreVault',
	},
	upload: {
		action: 'attachmentOffloadUploadSelected',
		operation: 'upload',
		title: 'attachmentOffloadConfirmTitle',
	},
} as const;

export default class AttachmentSelectionModal extends Modal {
	private unmount?: () => void;
	private selected?: Selection;
	private panel?: SelectionPanel;
	private resolve!: (paths: Selection | undefined) => void;

	constructor(
		app: App,
		private readonly options: { kind: OperationKind; groups: Array<Group> },
		private readonly translate: Translate<SelectionTranslations>,
	) {
		super(app);
	}

	async select(signal: AbortSignal, panel?: SelectionPanel) {
		this.panel = panel;
		const abort = () => this.finish();
		signal.throwIfAborted();
		signal.addEventListener('abort', abort, { once: true });
		try {
			return await new Promise<Selection | undefined>((resolve) => {
				this.resolve = resolve;
				if (panel) this.render();
				else this.open();
			});
		} catch (error) {
			this.finish();
			throw error;
		} finally {
			signal.removeEventListener('abort', abort);
		}
	}

	private finish() {
		if (this.panel) this.onClose();
		else this.close();
	}

	onOpen() {
		const { kind } = this.options;
		this.setTitle(
			this.translate(kind === 'sync' ? 'attachmentOffloadSync' : labels[kind].title),
		);
		this.render();
	}

	private render() {
		const { kind, groups } = this.options;
		const { panel } = this;
		const parent = panel?.element ?? this.contentEl;
		const actions = new Map<string, (typeof labels)[Action]['operation']>();
		for (const group of groups)
			for (const path of group.paths) actions.set(path, labels[group.kind].operation);
		const count = (action: Action) =>
			groups.find((group) => group.kind === action)?.paths.length ?? 0;
		const deleteRemote = count('deleteRemote');
		const deleteLocal = count('deleteLocal');
		const subtitle = this.translate('awaitingConfirmationSubtitle', {
			conflict: 0,
			deleteLocal,
			deleteRemote,
			total: actions.size,
		});
		const cancel = () => this.finish();
		const toolbar = panel ? undefined : parent.createDiv('nav-buttons-container');
		const container = panel
			? parent
			: parent.createDiv('se-max-h-50vh se-overflow-y-auto se-flex se-flex-col se-gap-1');
		if (!panel && kind === 'sync')
			container.createDiv({
				cls: 'se-px-1 se-text-[length:var(--font-ui-smaller)] se-text-[--text-muted]',
				text: subtitle,
			});
		if (deleteRemote)
			container.createDiv({
				cls: 'se-px-1 se-text-[length:var(--font-ui-smaller)] se-text-[--text-error]',
				text: this.translate('attachmentOffloadRemoteDescription'),
			});
		const back = toolbar?.createEl('button', {
			cls: 'clickable-icon nav-action-button se-text-[--text-error]!',
		});
		const submit = toolbar?.createEl('button');
		const tree = mountFileSelection(
			container.createDiv(),
			actions,
			this.translate,
			submit
				? (size) => {
						submit.disabled = !size;
					}
				: undefined,
		);
		this.unmount = tree.unmount;
		const confirm = () => {
			const selected = tree.getSelectedPaths();
			if (!selected.size) return;
			this.selected = new Map();
			for (const group of groups) {
				const chosen = group.paths.filter((path) => selected.has(path));
				if (chosen.length) this.selected.set(group.kind, new Set(chosen));
			}
			this.finish();
		};
		if (panel) {
			panel.update({
				cancel,
				confirm,
				element: parent,
				selection: tree.api,
				stage: 'awaitingConfirmation',
				subtitle,
				sync: panel.sync,
			});
			return;
		}
		if (!back || !submit) throw new Error('첨부 파일 선택 창을 열 수 없습니다.');
		setIcon(back, 'x');
		setTooltip(back, this.translate('cancel'));
		back.addEventListener('click', cancel);
		if (deleteRemote || deleteLocal) {
			submit.addClass('mod-warning');
			submit.setText(
				this.translate(
					kind === 'sync'
						? deleteRemote
							? 'attachmentOffloadSyncRemoteDelete'
							: 'attachmentOffloadSyncDelete'
						: labels[kind].action,
				),
			);
		} else {
			submit.addClasses(['clickable-icon', 'nav-action-button', 'se-text-[--color-green]!']);
			setIcon(submit, 'check');
			setTooltip(
				submit,
				this.translate(
					kind === 'sync' ? 'attachmentOffloadSyncConfirm' : labels[kind].action,
				),
			);
		}
		submit.addEventListener('click', confirm);
		(deleteLocal || deleteRemote ? back : submit).focus();
	}
	onClose() {
		try {
			this.unmount?.();
		} finally {
			this.unmount = undefined;
			this.contentEl.empty();
			this.resolve(this.selected);
		}
	}
}

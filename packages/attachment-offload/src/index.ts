import { getSyncPanels } from '../../plugin/src/components/file-tree';
import { ref } from '@hesprs/sync-engine-sdk';
import { Component, Notice, TFile } from 'obsidian';
import { ko as s3Ko } from '../../s3/src/i18n';
import { isObject } from '../../shared/src/validation';
import { DEFAULT_SETTINGS, validation } from '../../s3/src/validation';
import { toError } from '../../shared/src/error';
import { ko } from './i18n';
import attachmentOffloadSetting from './setting';
import { cleanAttachments, transferAttachments } from './operations';
import {
	createAssetFs,
	isAsset,
	registerAssetExclusion,
	sharesAssetBucket,
} from './storage/asset-fs';
import { isReservedPath, publicBase } from './attachments/references';
import AttachmentSelectionModal from './ui/SelectionModal';
import OperationNotice from './ui/operation-notice';
import { renderResultDetails } from './ui/ResultModal';
import type { Command, TAbstractFile } from 'obsidian';
import type { S3Settings } from '../../s3/src/validation';
import type { Context, Translate } from '@hesprs/sync-engine-sdk';
import type { TransferKind } from './attachments/service';
import type { AttachmentOffloadSettings } from './setting';
import type { OperationContext, OperationKind, OperationResult } from './operations';
import type { SelectionPanel, SelectionTranslations } from './ui/SelectionModal';

export default class AttachmentOffload extends Component {
	readonly moduleSettings: AttachmentOffloadSettings = {
		cacheMaxAge: 90 * 24 * 60 * 60,
		customS3: structuredClone(DEFAULT_SETTINGS),
		publicBaseUrl: '',
		useCustomS3: false,
	};
	private active = false;
	private controller?: AbortController;
	private readonly notice: OperationNotice;
	private readonly panels;
	private panel?: SelectionPanel;

	private clearPanel() {
		if (this.panel) this.panels.remove(this.panel.sync.id);
		this.panel = undefined;
	}

	constructor(
		private readonly ctx: {
			translate: Translate<SelectionTranslations>;
		} & Context,
	) {
		super();
		this.panels = getSyncPanels(ctx.syncs);
		ctx.registerI18n('ko', s3Ko);
		ctx.registerI18n('ko', ko);
		this.notice = new OperationNotice(ctx.app, ctx.translate);
	}

	readonly loadSettings = (data: Record<string, unknown>) => {
		const { cacheMaxAge, customS3, publicBaseUrl, useCustomS3 } = data;
		const settings = this.moduleSettings;
		if (
			typeof cacheMaxAge === 'number' &&
			Number.isSafeInteger(cacheMaxAge) &&
			cacheMaxAge >= 0
		)
			settings.cacheMaxAge = cacheMaxAge;
		if (typeof publicBaseUrl === 'string') settings.publicBaseUrl = publicBaseUrl.trim();
		if (typeof useCustomS3 === 'boolean') settings.useCustomS3 = useCustomS3;
		if (!isObject(customS3)) return;
		// Keep the object referenced by the S3 settings controls on external reload.
		for (const key of Object.keys(validation) as Array<keyof S3Settings>) {
			const value = validation[key](customS3[key]);
			if (value !== undefined) settings.customS3[key] = value as never;
		}
	};

	readonly start = () => this.load();
	readonly dispose = () => this.unload();

	onload() {
		this.active = true;

		this.register(
			registerAssetExclusion(this.ctx, () => {
				const primary = this.sharedAssetBucket();
				return primary?.prefix === '/' || primary?.prefix === '';
			}),
		);
		this.register(
			this.ctx.registerSetting({
				apply: attachmentOffloadSetting(this.ctx, this.moduleSettings),
				priority: 1356,
			}),
		);

		const label = this.ctx.translate('attachmentOffloadSync');
		const run = () =>
			void this.execute('sync', (ctx, result) => cleanAttachments(ctx, result, 'both'));
		this.panels.attachmentSync = run;
		this.register(() => {
			if (this.panels.attachmentSync === run) this.panels.attachmentSync = undefined;
		});
		this.addCommand({
			checkCallback: this.whenIdle(run),
			icon: 'refresh-cw',
			id: 'sync-attachments',
			name: label,
		});

		const transfers = [
			{
				icon: 'upload',
				kind: 'upload',
				noteId: 'upload-all-attachments-in-current-note',
				noteName: 'attachmentOffloadUploadNote',
			},
			{
				icon: 'download',
				kind: 'restore',
				noteId: 'restore-attachments-in-current-note',
				noteName: 'attachmentOffloadRestoreNote',
			},
		] as const;
		for (const { kind, noteId, noteName, icon } of transfers)
			this.addCommand({
				checkCallback: (checking) => {
					const file = this.ctx.app.workspace.getActiveFile();
					if (!this.isNote(file) || this.ctx.isBusy()) return false;
					if (!checking) this.transfer(kind, file);
					return true;
				},
				icon,
				id: noteId,
				name: this.ctx.translate(noteName),
			});

		this.addCommand({
			checkCallback: this.whenIdle(() => this.transfer('restore')),
			icon: 'download',
			id: 'restore-all-attachments-in-vault',
			name: this.ctx.translate('attachmentOffloadRestoreVault'),
		});
		this.registerEvent(
			this.ctx.app.workspace.on('file-menu', (menu, file) => {
				if (this.ctx.isBusy() || !this.isNote(file)) return;
				for (const { kind, noteName, icon } of transfers)
					menu.addItem((item) =>
						item
							.setTitle(this.ctx.translate(noteName))
							.setIcon(icon)
							.onClick(() => this.transfer(kind, file)),
					);
			}),
		);
		this.addCommand({
			checkCallback: (checking) => {
				const { controller } = this;
				if (!controller || controller.signal.aborted) return false;
				if (!checking) controller.abort();
				return true;
			},
			icon: 'x-circle',
			id: 'cancel-attachment-operation',
			name: this.ctx.translate('attachmentOffloadCancelOperation'),
		});
		this.addCommand({
			checkCallback: this.whenIdle(
				() =>
					void this.execute('deleteLocal', (ctx, result) =>
						cleanAttachments(ctx, result, 'local'),
					),
			),
			icon: 'trash-2',
			id: 'find-and-delete-unused-attachments-in-vault',
			name: this.ctx.translate('attachmentOffloadDeleteUnused'),
		});
		this.addCommand({
			checkCallback: this.whenIdle(
				() =>
					void this.execute('deleteRemote', (ctx, result) =>
						cleanAttachments(ctx, result, 'remote'),
					),
			),
			icon: 'cloud-off',
			id: 'find-and-delete-unused-remote-attachments',
			name: this.ctx.translate('attachmentOffloadDeleteRemote'),
		});
	}

	private whenIdle(run: () => void) {
		return (checking: boolean) => {
			if (checking) return !this.ctx.isBusy();
			run();
			return true;
		};
	}

	private isNote(file: TAbstractFile | null): file is TFile {
		return (
			file instanceof TFile &&
			file.extension === 'md' &&
			!isReservedPath(file.path, this.ctx.app.vault.configDir)
		);
	}

	private transfer(kind: TransferKind, file?: TFile) {
		void this.execute(
			kind,
			(ctx, result) => {
				const files = file
					? [file]
					: ctx.app.vault
							.getMarkdownFiles()
							.filter((candidate) => this.isNote(candidate));
				return transferAttachments(ctx, result, files, kind);
			},
			file,
		);
	}

	onunload() {
		this.active = false;
		this.clearPanel();
		this.controller?.abort();
		this.notice.dispose();
	}

	private addCommand(command: Command) {
		const { id } = command;
		this.ctx.addCommand(command);
		this.register(() => this.ctx.removeCommand(id));
	}

	private sharedAssetBucket(): S3Settings | undefined {
		if (this.ctx.settings.remoteFs !== 's3') return;
		const primary = this.ctx.settings.modules.s3 as S3Settings | undefined;
		if (!primary) return;
		if (
			!this.moduleSettings.useCustomS3 ||
			sharesAssetBucket(primary, this.moduleSettings.customS3)
		)
			return primary;
	}

	private async execute(
		kind: OperationKind,
		work: (ctx: OperationContext, result: OperationResult) => Promise<void>,
		note?: TFile,
	) {
		if (!this.active) return;
		if (this.ctx.isBusy()) {
			new Notice(this.ctx.translate('attachmentOffloadBusy'));
			return;
		}
		const controller = new AbortController();
		const result: OperationResult = { completed: 0, failures: [], skipped: [] };
		let unsubscribe: (() => void) | undefined;
		const { signal } = controller;
		const { translate, registerGlobalLock } = this.ctx;
		const uploading = kind === 'upload' || kind === 'sync';
		const titles = {
			deleteLocal: 'attachmentOffloadDeleteTitle',
			deleteRemote: 'attachmentOffloadRemoteTitle',
			restore: note ? 'attachmentOffloadRestoreNote' : 'attachmentOffloadRestoreVault',
			sync: 'attachmentOffloadSync',
			upload: 'attachmentOffloadUploadNote',
		} as const;
		const sync = {
			id: `attachment-offload-${crypto.randomUUID()}`,
			started: Date.now(),
			trigger: translate(titles[kind]),
		};
		const cancel = () => controller.abort();
		let executing = false;
		const progress: OperationContext['progress'] = (key, value) => {
			signal.throwIfAborted();
			if (this.panel)
				this.panels.update({
					cancel,
					current: value?.current,
					element: this.panel.element,
					stage: executing ? 'executing' : 'planning',
					subtitle: value
						? `${translate(key)} ${value.completed}/${value.total}`
						: translate(key),
					sync,
				});
			else this.notice.showProgress(translate(key), value, cancel);
		};
		const unlock = registerGlobalLock(ref(true));
		this.controller = controller;
		try {
			this.notice.dispose();
			this.clearPanel();
			await this.ctx.openSyncView();
			signal.throwIfAborted();
			this.panel = {
				element: createDiv('empty:se-hidden'),
				sync,
				update: this.panels.update,
			};
			progress('attachmentOffloadPreparing');
			if (this.panel && !this.panel.element.isConnected) this.clearPanel();
			const { useCustomS3, cacheMaxAge, publicBaseUrl } = this.moduleSettings;
			const connection = () =>
				JSON.stringify(
					useCustomS3 ? this.moduleSettings.customS3 : this.ctx.settings.modules.s3,
				);
			const initialConnection = kind === 'deleteLocal' ? undefined : connection();
			const guard = () => {
				signal.throwIfAborted();
				if (kind === 'deleteLocal') return;
				if (
					!useCustomS3 &&
					(this.ctx.settings.remoteFs !== 's3' || !this.ctx.loadedModules.has('s3'))
				)
					throw new Error('S3 모듈을 활성화하고 원격 저장소로 선택하세요.');
				const sharedBucket = this.sharedAssetBucket();
				if (sharedBucket && isAsset(sharedBucket.prefix))
					throw new Error('기본 동기화의 S3 접두사가 첨부 파일 저장 경로와 겹칩니다.');
				if (
					useCustomS3 !== this.moduleSettings.useCustomS3 ||
					initialConnection !== connection() ||
					(uploading && publicBaseUrl !== this.moduleSettings.publicBaseUrl)
				)
					throw new Error(
						'작업 중 S3 연결 또는 공개 URL이 변경되었습니다. 다시 실행하세요.',
					);
			};
			guard();
			if (kind !== 'deleteLocal' && !useCustomS3)
				unsubscribe = this.ctx.on('moduleUnloaded', (id) => {
					if (id === 's3') controller.abort();
				});

			const ctx: OperationContext = {
				app: this.ctx.app,
				confirm: async (groups) => {
					if (!groups.some(({ paths }) => paths.length)) return;
					const paths = groups[0].paths;
					guard();
					if (
						kind === 'restore' &&
						(paths.length === 1 || !this.ctx.settings.confirmTasksInSync)
					) {
						executing = true;
						return new Map([[kind, new Set(paths)]]);
					}
					progress('attachmentOffloadSyncDisplay');
					await new Promise<void>((resolve) => setTimeout(resolve, 0));
					guard();
					this.notice.dispose();
					if (this.panel && !this.panel.element.isConnected) this.clearPanel();
					this.panel?.element.empty();
					const selected = await new AttachmentSelectionModal(
						this.ctx.app,
						{ groups, kind },
						translate,
					).select(signal, this.panel);
					this.panel?.element.empty();
					executing = true;
					guard();
					if (selected?.size) return selected;
					result.cancelled = true;
				},
				guard,
				openRemote: (beforeDelete) =>
					createAssetFs(this.ctx, {
						beforeDelete,
						cacheMaxAge,
						custom: useCustomS3 ? this.moduleSettings.customS3 : undefined,
						guard,
					}),
				progress,
				publicBaseUrl: uploading ? publicBase(publicBaseUrl) : publicBaseUrl,
				signal,
			};
			await work(ctx, result);
		} catch (error) {
			if (!signal.aborted) result.failures.push(toError(error).message);
		} finally {
			if (signal.aborted) result.cancelled = true;
			unsubscribe?.();
			this.controller = undefined;
			unlock();
			this.notice.dispose();
		}
		if (!this.active) return;
		this.ctx.dispatch(
			'logGeneral',
			`Attachment Offload (${kind}): completed=${result.completed}, skipped=${result.skipped.length}, failed=${result.failures.length}, cancelled=${Boolean(result.cancelled)}`,
		);

		this.panel?.element.empty();
		const stage = result.failures.length
			? 'failed'
			: result.cancelled
				? 'cancelled'
				: result.completed
					? 'completed'
					: 'noop';
		const subtitle = this.notice.summary(kind, result);
		if (!this.panel) this.notice.showOutcome(subtitle, result);
		this.panels.update({
			renderDetails:
				result.skipped.length || result.failures.length
					? () => {
							const list = createDiv();
							renderResultDetails(list, result, translate);
							return list;
						}
					: undefined,
			stage,
			subtitle,
			sync: {
				...sync,
				ended: Date.now(),
				outcome: stage === 'failed' ? new Error(subtitle) : stage,
			},
		});

		this.panel = undefined;
	}
}

import { toError } from '../../shared/src/error';
import { readNote, updateNote, validateNote } from './attachments/notes';
import { hashAttachment } from './attachments/references';
import { applyTransfer, planTransfer } from './attachments/service';
import createUnusedAttachmentScanner from './cleanup/local-scanner';
import { listUnusedRemoteAttachments, sameRemoteAttachment } from './cleanup/remote';
import { sameFile, snapshotFile } from './storage/file-snapshot';
import { createAttachmentIO, readAttachment } from './storage/vault-io';
import type { Progress, SucceededTaskResult } from '@hesprs/sync-engine-sdk';
import type { TFile } from 'obsidian';
import type { NoteContext, NoteSnapshot } from './attachments/notes';
import type { Replacement, Transfer, TransferKind } from './attachments/service';
import type { AttachmentOffloadTranslations } from './i18n';
import type { AssetFs } from './storage/asset-fs';

export type Action = TransferKind | 'deleteLocal' | 'deleteRemote';
export const fileOperations = {
	deleteLocal: 'removeLocal',
	deleteRemote: 'removeRemote',
	restore: 'download',
	upload: 'upload',
} as const;
export type OperationKind = Action | 'sync';
export type Group = { kind: Action; paths: Array<string> };
export type Selection = Map<Action, Set<string>>;
export type OperationResult = {
	completed: number;
	counts?: Partial<Record<Action, number>>;
	tasks?: Array<SucceededTaskResult>;
	failures: Array<string>;
	skipped: Array<string>;
	cancelled?: boolean;
};
export type OperationContext = NoteContext & {
	publicBaseUrl: string;
	confirm: (groups: Array<Group>) => Promise<Selection | undefined>;
	progress: (key: keyof AttachmentOffloadTranslations, progress?: Progress) => void;
	openRemote: (beforeDelete?: () => void) => AssetFs;
};

function recordCompleted(result: OperationResult, action: Action, key: string) {
	result.completed++;
	const counts = (result.counts ??= {});
	counts[action] = (counts[action] ?? 0) + 1;
	// The panel groups repeated references by operation and path.
	const tasks = (result.tasks ??= []);
	tasks.push({ isDir: false, key, name: fileOperations[action], type: 'succeeded' });
}

function createTransferPlan(ctx: OperationContext, result: OperationResult, kind: TransferKind) {
	const { guard } = ctx;
	const plans: Array<{ note: NoteSnapshot; transfers: Array<Transfer> }> = [];
	const paths = new Set<string>();
	// Bound cache waits across the entire run, even if many notes are not indexed.
	const metadataDeadline = Date.now() + 10_000;
	const addNote = async (file: TFile, text?: string) => {
		try {
			const note = await readNote(ctx, file, { metadataDeadline, text });
			const transfers: Array<Transfer> = [];
			for (const reference of note.references) {
				let transfer: Transfer | undefined;
				try {
					transfer = planTransfer(ctx.app, reference, note.path, kind);
				} catch (error) {
					result.failures.push(`${note.path}: ${toError(error).message}`);
					continue;
				}
				if (!transfer) continue;
				transfers.push(transfer);
				paths.add(transfer.path);
			}
			if (transfers.length) plans.push({ note, transfers });
		} catch (error) {
			guard();
			result.failures.push(`${file.path}: ${toError(error).message}`);
		}
	};
	const select = (selected: Set<string>) => {
		let total = 0;
		for (const plan of plans) {
			plan.transfers = plan.transfers.filter(({ path }) => selected.has(path));
			total += plan.transfers.length;
		}
		return { kind, plans, total };
	};
	return { addNote, paths, plans, select };
}

type TransferPlan = ReturnType<typeof createTransferPlan>;

export async function transferAttachments(
	ctx: OperationContext,
	result: OperationResult,
	files: Array<TFile>,
	kind: TransferKind,
) {
	const { addNote, paths, select } = createTransferPlan(ctx, result, kind);
	for (const [index, file] of files.entries()) {
		ctx.progress('attachmentOffloadPreparing', {
			completed: index,
			current: file.path,
			total: files.length,
		});
		await addNote(file);
	}
	const selected = await ctx.confirm([{ kind, paths: [...paths] }]);
	const targets = selected?.get(kind);
	if (targets) await runTransfers(ctx, result, select(targets));
}

async function runTransfers(
	ctx: OperationContext,
	result: OperationResult,
	{ kind, plans, total }: ReturnType<TransferPlan['select']>,
	cleanup?: { pending: Array<() => Promise<void>>; deleting: Set<string> },
) {
	const { guard, progress } = ctx;
	const transferring =
		kind === 'upload' ? 'attachmentOffloadUploading' : 'attachmentOffloadDownloading';
	const io = createAttachmentIO({
		app: ctx.app,
		deleting: cleanup?.deleting,
		guard,
		publicBaseUrl: ctx.publicBaseUrl,
		remote: ctx.openRemote(),
	});

	let completed = 0;
	for (const { note, transfers } of plans) {
		if (!transfers.length) continue;
		try {
			const replacements: Array<Replacement & { path: string }> = [];
			for (const [index, transfer] of transfers.entries()) {
				validateNote(ctx, note);
				progress(transferring, {
					completed: completed + index,
					current: transfer.path,
					total,
				});
				try {
					const replacement = await applyTransfer(io, transfer, note.path);
					replacements.push({ ...replacement, path: transfer.path });
				} catch (error) {
					guard();
					result.failures.push(
						`${note.path}: ${transfer.path}: ${toError(error).message}`,
					);
				}
			}
			if (replacements.length) {
				const commit = async () => {
					await updateNote(ctx, note, replacements);
					for (const { path } of replacements) recordCompleted(result, kind, path);
				};
				if (cleanup) cleanup.pending.push(commit);
				else await commit();
			}
		} catch (error) {
			guard();
			result.failures.push(`${note.path}: ${toError(error).message}`);
		}
		completed += transfers.length;
	}
	if (cleanup) progress(transferring, { completed, total });
}

type Scan = Awaited<ReturnType<ReturnType<typeof createUnusedAttachmentScanner>['scan']>>;
type RemoteTargets = Awaited<ReturnType<typeof listUnusedRemoteAttachments>>;

async function deleteLocal(
	ctx: OperationContext,
	result: OperationResult,
	fresh: Scan,
	targets: Array<ReturnType<typeof snapshotFile>>,
) {
	const unused = new Set(fresh.unused);

	for (const [index, snapshot] of targets.entries()) {
		fresh.validate();
		ctx.progress('attachmentOffloadDeleting', {
			completed: index,
			current: snapshot.path,
			total: targets.length,
		});
		if (!unused.has(snapshot.file) || !sameFile(ctx.app.vault, snapshot)) {
			result.skipped.push(snapshot.path);
			continue;
		}
		try {
			await ctx.app.fileManager.trashFile(snapshot.file);
			recordCompleted(result, 'deleteLocal', snapshot.path);
		} catch (error) {
			ctx.guard();
			result.failures.push(`${snapshot.path}: ${toError(error).message}`);
		}
	}
	ctx.progress('attachmentOffloadDeleting', { completed: targets.length, total: targets.length });
}

async function deleteRemote(
	ctx: OperationContext,
	result: OperationResult,
	fresh: Scan,
	{ remote, targets }: { remote: AssetFs; targets: RemoteTargets },
) {
	for (const [index, { file, hash }] of targets.entries()) {
		fresh.validate();
		ctx.progress('attachmentOffloadDeletingRemote', {
			completed: index,
			current: file.key,
			total: targets.length,
		});
		if (fresh.hashes.has(hash)) {
			result.skipped.push(file.key);
			continue;
		}
		try {
			const current = await remote.stat(file.key);
			fresh.validate();
			if (!current || current.isDir || !sameRemoteAttachment(file, current)) {
				result.skipped.push(file.key);
				continue;
			}
			await remote.delete(file.key);
			recordCompleted(result, 'deleteRemote', file.key);
		} catch (error) {
			ctx.guard();
			result.failures.push(`${file.key}: ${toError(error).message}`);
		}
	}
	ctx.progress('attachmentOffloadDeletingRemote', {
		completed: targets.length,
		total: targets.length,
	});
}

// Protect existing objects that will be reused by uploads, even if no note links to them yet.
async function protectUploads(
	ctx: OperationContext,
	uploads: TransferPlan,
	candidates: RemoteTargets,
) {
	const sizes = new Set(candidates.map(({ file }) => file.size));
	const hashes = new Set<string>();
	const matching = new Map<string, TFile>();
	for (const { transfers } of uploads.plans)
		for (const transfer of transfers) {
			if (
				transfer.kind !== 'upload' ||
				matching.has(transfer.path) ||
				!sizes.has(transfer.local.size)
			)
				continue;
			matching.set(transfer.path, transfer.local.file);
		}
	let completed = 0;
	for (const [current, file] of matching) {
		ctx.progress('attachmentOffloadCheckingUploads', {
			completed,
			current,
			total: matching.size,
		});
		const { bytes, validate } = await readAttachment(ctx, file);
		hashes.add(await hashAttachment(bytes));
		validate();
		completed++;
	}
	return candidates.filter(({ hash }) => !hashes.has(hash));
}

function combinedProgress(ctx: OperationContext, total: number): OperationContext {
	const counts = new Map<keyof AttachmentOffloadTranslations, number>();
	return {
		...ctx,
		progress: (key, value) => {
			if (!value) return;
			counts.set(key, value.completed);
			const completed = [...counts.values()].reduce((sum, count) => sum + count, 0);
			ctx.progress('attachmentOffloadSyncProgress', {
				completed,
				current: value.current,
				total,
			});
		},
	};
}

export async function cleanAttachments(
	ctx: OperationContext,
	result: OperationResult,
	kind: 'local' | 'remote' | 'both',
) {
	let fresh: Scan | undefined;
	const remote = kind === 'local' ? undefined : ctx.openRemote(() => fresh?.validate());
	const scanner = createUnusedAttachmentScanner(ctx.app, ctx.guard);
	try {
		const searching =
			kind === 'remote' ? 'attachmentOffloadSearchingRemote' : 'attachmentOffloadSearching';
		const uploads = kind === 'both' ? createTransferPlan(ctx, result, 'upload') : undefined;
		const progress = (completed: number, total: number, current: string) =>
			ctx.progress(searching, { completed, current, total });
		ctx.progress(searching);
		const [listing, local] = await Promise.allSettled([
			remote?.list(ctx.signal),
			scanner.scan(kind, { onNote: uploads?.addNote, progress }).then((scan) => {
				if (remote) ctx.progress('attachmentOffloadSearchingRemote');
				return scan;
			}),
		]);
		ctx.guard();
		if (local.status === 'rejected') throw local.reason;
		if (listing.status === 'rejected') throw listing.reason;
		const scan = local.value;
		const snapshots = scan.unused
			.filter((file) => !uploads?.paths.has(file.path))
			.map(snapshotFile);
		let candidates = listUnusedRemoteAttachments(listing.value ?? [], scan.hashes);
		if (uploads && candidates.length)
			candidates = await protectUploads(ctx, uploads, candidates);
		scan.validate();
		const groups: Array<Group> = [];
		if (uploads) groups.push({ kind: 'upload', paths: [...uploads.paths] });
		if (kind !== 'remote')
			groups.push({ kind: 'deleteLocal', paths: snapshots.map(({ path }) => path) });
		if (remote)
			groups.push({ kind: 'deleteRemote', paths: candidates.map(({ file }) => file.key) });
		const selected = await ctx.confirm(groups);
		if (!selected) return;
		const localTargets = snapshots.filter(({ path }) => selected.get('deleteLocal')?.has(path));
		const remoteTargets = candidates.filter(({ file }) =>
			selected.get('deleteRemote')?.has(file.key),
		);
		const selectedUploads = selected.get('upload');
		const transfer = selectedUploads && uploads?.select(selectedUploads);
		if (!localTargets.length && !remoteTargets.length) {
			if (transfer) await runTransfers(ctx, result, transfer);
			return;
		}
		ctx.progress(searching);
		const recheck = localTargets.length ? (remoteTargets.length ? 'both' : 'local') : 'remote';
		fresh = await scanner.scan(recheck, {
			localTargets: new Set(localTargets.map(({ file }) => file)),
			progress,
		});
		const pending: Array<() => Promise<void>> = [];
		const total = localTargets.length + remoteTargets.length + (transfer?.total ?? 0);
		const execution = uploads ? combinedProgress(ctx, total) : ctx;
		const tasks: Array<Promise<void>> = [];
		if (transfer)
			tasks.push(
				runTransfers(execution, result, transfer, {
					deleting: new Set(remoteTargets.map(({ file }) => file.key)),
					pending,
				}),
			);
		if (localTargets.length) tasks.push(deleteLocal(execution, result, fresh, localTargets));
		if (remote && remoteTargets.length)
			tasks.push(deleteRemote(execution, result, fresh, { remote, targets: remoteTargets }));
		// Keep the lock and scanner alive until every request settles. Our own note writes
		// must not invalidate the deletion snapshot while another lane is still using it.
		const outcomes = await Promise.allSettled(tasks);
		ctx.guard();
		for (const outcome of outcomes)
			if (outcome.status === 'rejected')
				result.failures.push(toError(outcome.reason).message);
		for (const [index, commit] of pending.entries()) {
			ctx.guard();
			ctx.progress('attachmentOffloadUpdatingNotes', {
				completed: index,
				total: pending.length,
			});
			try {
				await commit();
			} catch (error) {
				ctx.guard();
				result.failures.push(toError(error).message);
			}
		}
	} finally {
		scanner.unload();
	}
}

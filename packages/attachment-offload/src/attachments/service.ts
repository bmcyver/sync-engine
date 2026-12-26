import { sameFile, snapshotFile } from '../storage/file-snapshot';
import {
	assetHash,
	assetKey,
	assetUrlPath,
	attachmentContentType,
	attachmentExtension,
	attachmentPath,
	decodeReference,
	encodeReference,
	hashAttachment,
	isDocument,
	isRemoteReference,
	isReservedPath,
	referenceTarget,
} from './references';
import restoreReference, { escapeLabel, localReference, remoteLabel } from './restore-reference';
import type { App, TFile } from 'obsidian';
import type { AttachmentReference } from './references';
import type { AttachmentIO } from '../storage/vault-io';

export type Replacement = { reference: AttachmentReference; value: string; validate: () => void };

export type TransferKind = 'upload' | 'restore';

export type Transfer = { reference: AttachmentReference; path: string } & (
	| { kind: 'upload'; local: ReturnType<typeof snapshotFile> }
	| { kind: 'restore'; target: NonNullable<ReturnType<typeof restoreTarget>> }
);

export function planTransfer(
	app: App,
	reference: AttachmentReference,
	source: string,
	kind: TransferKind,
): Transfer | undefined {
	if (kind === 'restore') {
		const target = restoreTarget(reference, app.vault.configDir);
		if (target) return { kind, path: target.path, reference, target };
	} else {
		const file = uploadFile(app, reference, source);
		if (file) return { kind, local: snapshotFile(file), path: file.path, reference };
	}
}

export function applyTransfer(io: AttachmentIO, transfer: Transfer, source: string) {
	io.guard();
	if (transfer.kind === 'restore')
		return restoreAttachment(io, transfer.reference, source, transfer.target);
	const { local, path, reference } = transfer;
	if (!sameFile(io.app.vault, local)) throw new Error(`첨부 파일이 변경되었습니다: ${path}`);
	if (uploadFile(io.app, reference, source) !== local.file)
		throw new Error(`첨부 파일의 참조가 변경되었습니다: ${path}`);
	return uploadAttachment(io, reference, local.file, path);
}

function uploadFile(app: App, reference: AttachmentReference, source: string) {
	if (isRemoteReference(reference.target)) return;
	const target = referenceTarget(reference);
	if (!target || isDocument(target)) return;
	const file = app.metadataCache.getFirstLinkpathDest(target, source);
	if (!file || isDocument(file.path) || isReservedPath(file.path, app.vault.configDir)) return;
	return file;
}

async function ensureUploaded(io: AttachmentIO, file: TFile, path: string) {
	const cached = io.uploadsByFile.get(file);
	if (cached) {
		cached.validate();
		return cached;
	}
	const { bytes, validate } = await io.read(file);
	const hash = await hashAttachment(bytes);
	validate();
	const key = assetKey(hash, attachmentExtension(path));
	if (io.deleting?.has(key)) throw new Error('삭제 대상으로 선택된 첨부 파일입니다.');
	if (!io.uploaded.has(key)) {
		if (await io.remote.exists(key)) {
			const existing = await io.remote.read(key);
			if ((await hashAttachment(existing)) !== hash)
				throw new Error(`원격 첨부 파일의 SHA-256이 일치하지 않습니다: ${path}`);
		} else
			await io.remote.write(key, bytes, {
				isDir: false,
				key,
				meta: () => ({}),
				mtime: file.stat.mtime,
				size: bytes.byteLength,
				uid: hash,
			});

		io.uploaded.add(key);
	}
	validate();
	const uploaded = { key, validate };
	io.uploadsByFile.set(file, uploaded);
	return uploaded;
}

async function uploadAttachment(
	io: AttachmentIO,
	reference: AttachmentReference,
	file: TFile,
	path: string,
): Promise<Replacement> {
	const { label, metadata } = localReference(reference.raw, path, Boolean(reference.property));
	const encoded = encodeReference(metadata);
	const { key, validate } = await ensureUploaded(io, file, path);
	const url = `${io.publicBaseUrl}/${assetUrlPath(key)}#seio=${encoded}`;
	if (reference.property) return { reference, validate, value: url };
	const image =
		reference.embed && attachmentContentType(attachmentExtension(path)).startsWith('image/');
	const prefix = image ? `![${label}]` : `[${label || escapeLabel(file.name)}]`;
	return { reference, validate, value: `${prefix}(${url})` };
}

function restoreTarget(reference: AttachmentReference, configDir: string) {
	if (!isRemoteReference(reference.target) || !reference.target.includes('#seio=')) return;
	const url = new URL(reference.target);
	if (!url.hash.startsWith('#seio=')) return;
	// URL.hash percent-encodes Unicode. Read the original fragment for the length limit.
	const decoded = decodeReference(
		reference.target.slice(reference.target.indexOf('#') + '#seio='.length),
	);
	const path = attachmentPath(decoded, configDir);
	const encoded = url.pathname.slice(url.pathname.lastIndexOf('/.seio-assets/') + 1);
	const key = decodeURIComponent(encoded);
	const hash = assetHash(key);
	if (
		!['http:', 'https:'].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.search ||
		!hash ||
		key !== assetKey(hash, attachmentExtension(path)) ||
		encoded !== assetUrlPath(key)
	)
		throw new Error('잘못된 첨부 파일 URL입니다.');
	if (reference.property ? decoded.type > 1 : decoded.alias !== undefined)
		throw new Error('첨부 파일 참조 형식이 일치하지 않습니다.');
	return { hash, key, label: remoteLabel(reference), metadata: decoded, path };
}

async function restoreAttachment(
	io: AttachmentIO,
	reference: AttachmentReference,
	source: string,
	target: NonNullable<ReturnType<typeof restoreTarget>>,
): Promise<Replacement> {
	const cacheKey = JSON.stringify([target.key, target.path]);
	let restored = io.restored.get(cacheKey);
	if (!restored) {
		const bytes = await io.remote.read(target.key);
		if ((await hashAttachment(bytes)) !== target.hash)
			throw new Error(`첨부 파일의 SHA-256이 일치하지 않습니다: ${target.path}`);
		io.guard();
		restored = await io.restore(target.path, bytes, target.hash);
		io.restored.set(cacheKey, restored);
	}
	const { file, validate } = restored;
	validate();
	return {
		reference,
		validate,
		value: restoreReference(io.app, file, source, target),
	};
}

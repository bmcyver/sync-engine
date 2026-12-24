import { binaryToArrayBuffer, toBinary } from '../../../shared/src/binary';
import { dirname, recursiveKeys, stripEndSlash } from '../../../shared/src/path';
import { hashAttachment } from '../attachments/references';
import { sameFile, snapshotFile } from './file-snapshot';
import type { Binary } from '@hesprs/sync-engine-sdk';
import type { App, TFile } from 'obsidian';
import type { AssetFs } from './asset-fs';

export async function readAttachment({ app, guard }: { app: App; guard: () => void }, file: TFile) {
	guard();
	const snapshot = snapshotFile(file);
	const bytes = toBinary(await app.vault.readBinary(file));
	const validate = () => {
		guard();
		if (!sameFile(app.vault, snapshot))
			throw new Error(`첨부 파일이 변경되었습니다: ${snapshot.path}`);
	};
	validate();
	return { bytes, validate };
}

export function createAttachmentIO({
	app,
	deleting,
	guard,
	publicBaseUrl,
	remote,
}: {
	app: App;
	deleting?: Set<string>;
	guard: () => void;
	publicBaseUrl: string;
	remote: AssetFs;
}) {
	const { vault } = app;
	const read = (file: TFile) => readAttachment({ app, guard }, file);
	return {
		app,
		deleting,
		guard,
		publicBaseUrl,
		read,
		remote,
		restore: async (path: string, bytes: Binary, hash: string) => {
			guard();
			for (const key of recursiveKeys(dirname(path))) {
				const folder = stripEndSlash(key);
				guard();
				if (vault.getFolderByPath(folder)) continue;
				try {
					await vault.createFolder(folder);
				} catch (error) {
					if (!vault.getFolderByPath(folder)) throw error;
				}
			}
			guard();
			const existing = vault.getAbstractFileByPath(path);
			try {
				if (!existing) await vault.createBinary(path, binaryToArrayBuffer(bytes));
			} catch (error) {
				if (!vault.getFileByPath(path)) throw error;
			}
			guard();
			const file = vault.getFileByPath(path);
			if (!file) throw new TypeError(`같은 경로에 폴더가 있습니다: ${path}`);
			const current = await read(file);
			if ((await hashAttachment(current.bytes)) !== hash)
				throw new Error(`같은 경로에 다른 첨부 파일이 있습니다: ${path}`);
			current.validate();
			return { file, validate: current.validate };
		},
		restored: new Map<string, { file: TFile; validate: () => void }>(),
		uploaded: new Set<string>(),
		uploadsByFile: new Map<TFile, { key: string; validate: () => void }>(),
	};
}

export type AttachmentIO = ReturnType<typeof createAttachmentIO>;

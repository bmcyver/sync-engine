import { assetHash } from '../attachments/references';
import type { FileStat, Stat } from '@hesprs/sync-engine-sdk';

export function listUnusedRemoteAttachments(files: Array<Stat>, hashes: Set<string>) {
	const candidates: Array<{ file: FileStat; hash: string }> = [];
	for (const file of files) {
		if (file.isDir) continue;
		const hash = assetHash(file.key);
		if (hash && !hashes.has(hash)) candidates.push({ file, hash });
	}
	return candidates.sort((a, b) => a.file.key.localeCompare(b.file.key));
}

export function sameRemoteAttachment(a: FileStat, b: FileStat): boolean {
	return (
		a.key === b.key &&
		a.uid === b.uid &&
		a.size === b.size &&
		Math.floor(a.mtime / 1000) === Math.floor(b.mtime / 1000)
	);
}

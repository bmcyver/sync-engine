import type { TFile, Vault } from 'obsidian';

export function snapshotFile(file: TFile) {
	return { file, mtime: file.stat.mtime, path: file.path, size: file.stat.size };
}

export function sameFile(vault: Vault, snapshot: ReturnType<typeof snapshotFile>): boolean {
	const { file, path, mtime, size } = snapshot;
	return (
		vault.getFileByPath(path) === file &&
		file.path === path &&
		file.stat.mtime === mtime &&
		file.stat.size === size
	);
}

import { Component, getLinkpath, parseYaml, TextFileView } from 'obsidian';
import {
	isDocument,
	isRemoteReference,
	isReservedPath,
	visitPropertyStrings,
} from '../attachments/references';
import { sameFile, snapshotFile } from '../storage/file-snapshot';
import type { App, TFile } from 'obsidian';

// Aho–Corasick finds overlapping filenames in one pass, including suffixes
// such as both "photo.png" and "old-photo.png". Keep every duplicate path.
class NameNode {
	readonly next = new Map<string, NameNode>();
	readonly paths: Array<string> = [];
	fallback?: NameNode;
	suffix?: NameNode;
}

function indexNames(files: Array<TFile>) {
	const root = new NameNode();
	const insert = (name: string, path: string) => {
		let node = root;
		for (const char of name) {
			let child = node.next.get(char);
			if (!child) {
				child = new NameNode();
				node.next.set(char, child);
			}
			node = child;
		}
		node.paths.push(path);
	};
	for (const file of files) {
		insert(file.name, file.path);
		for (const ending of [']]', '|', '#']) insert(`[[${file.basename}${ending}`, file.path);
	}
	const advance = (node: NameNode, char: string): NameNode => {
		while (node.fallback && !node.next.has(char)) node = node.fallback;
		return node.next.get(char) ?? root;
	};
	const queue = [...root.next.values()];
	for (const node of queue) {
		node.fallback ??= root;
		for (const [char, child] of node.next) {
			const fallback = advance(node.fallback, char);
			child.fallback = fallback;
			child.suffix = fallback.paths.length ? fallback : fallback.suffix;
			queue.push(child);
		}
	}
	return (text: string, used: Set<string>) => {
		let node = root;
		for (const char of text) {
			node = advance(node, char);
			for (
				let match: NameNode | undefined = node.paths.length ? node : node.suffix;
				match;
				match = match.suffix
			) {
				if (!match.paths.length) continue;
				for (const path of match.paths) used.add(path);
				match.paths.length = 0;
			}
		}
	};
}

class AttachmentScanner extends Component {
	private revision = 0;

	constructor(
		private readonly app: App,
		private readonly guard: () => void,
	) {
		super();
	}

	onload() {
		const { vault, workspace } = this.app;
		const changed = (file: { path: string }, oldPath?: string) => {
			if (isDocument(file.path) || (oldPath && isDocument(oldPath))) this.revision++;
		};
		this.registerEvent(vault.on('create', changed));
		this.registerEvent(vault.on('modify', changed));
		this.registerEvent(vault.on('rename', changed));
		this.registerEvent(vault.on('delete', changed));
		this.registerEvent(
			workspace.on('editor-change', () => {
				this.revision++;
			}),
		);
	}

	async scan(
		kind: 'local' | 'remote' | 'both',
		options?: {
			progress: (completed: number, total: number, current: string) => void;
			onNote?: (file: TFile, text: string) => Promise<void>;
			localTargets?: Set<TFile>;
		},
	) {
		const { app, guard } = this;
		const { vault, metadataCache } = app;
		guard();
		const revision = this.revision;
		const files = vault
			.getFiles()
			.filter((file) => !isReservedPath(file.path, vault.configDir));
		const documents = files.filter((file) => isDocument(file.path)).map(snapshotFile);
		const attachments =
			kind === 'remote'
				? []
				: files.filter(
						(file) =>
							!isDocument(file.path) &&
							(!options?.localTargets || options.localTargets.has(file)),
					);
		const used = new Set<string>();
		const markNames = indexNames(attachments);
		const hashes = new Set<string>();

		const editors = this.getOpenDocuments();
		const editorTexts = new Map<TFile, Array<string>>();

		for (const { file, text } of editors.values()) {
			const texts = editorTexts.get(file);
			if (texts) texts.push(text);
			else editorTexts.set(file, [text]);
		}
		const validate = () => {
			guard();
			const fail = () => {
				throw new Error('검색 후 노트가 변경되어 삭제를 중단했습니다. 다시 검색하세요.');
			};
			if (this.revision !== revision) fail();
			const current = vault
				.getFiles()
				.filter(
					(file) => isDocument(file.path) && !isReservedPath(file.path, vault.configDir),
				);
			if (
				current.length !== documents.length ||
				documents.some((snapshot) => !sameFile(vault, snapshot))
			)
				fail();
			const currentViews = this.getOpenDocuments();
			if (currentViews.size !== editors.size) fail();
			for (const [view, { file, text }] of currentViews) {
				const original = editors.get(view);
				if (original?.file !== file || original.text !== text) fail();
			}
		};
		const mark = (target: string, source: string) => {
			if (isRemoteReference(target)) return;
			const file = metadataCache.getFirstLinkpathDest(getLinkpath(target), source);
			if (file) used.add(file.path);
		};
		const batchSize = 8;
		for (let offset = 0; offset < documents.length; offset += batchSize) {
			guard();
			const batch = documents.slice(offset, offset + batchSize);
			options?.progress(offset, documents.length, batch[0].path);
			const contents = await Promise.allSettled(batch.map(({ file }) => vault.read(file)));
			for (const [index, { file, path }] of batch.entries()) {
				const content = contents[index];
				if (content.status === 'rejected') throw content.reason;
				const text = content.value;
				guard();
				if (file.extension === 'md' && options?.onNote) await options.onNote(file, text);
				const texts = new Set([text, ...(editorTexts.get(file) ?? [])]);
				if (kind !== 'remote') {
					const cache = metadataCache.getFileCache(file);
					for (const { link } of cache?.links ?? []) mark(link, path);
					for (const { link } of cache?.embeds ?? []) mark(link, path);
					for (const { link } of cache?.frontmatterLinks ?? []) mark(link, path);
					for (const target of Object.keys(metadataCache.resolvedLinks[path] ?? {}))
						used.add(target);
				}
				for (const value of texts) {
					const searchable = searchableText(file, value);
					if (kind !== 'local') {
						for (const [, hash] of decodeEscapes(searchable).matchAll(
							/\.seio-assets\/(?<hash>[a-f0-9]{64})/gu,
						))
							hashes.add(hash);
						if (kind === 'remote') continue;
					}
					// Conservatively retain literal filenames and unsaved links when the
					// metadata cache has not caught up. False positives only retain files.
					const localText = decodeEscapes(
						searchable.replaceAll(
							/(?:!?\[(?:\\.|[^\]\\\r\n])*\]\()?https?:\/\/[^\s<>#()]*\/\.seio-assets\/[a-f0-9]{64}[^\s<>#()]*#seio=[0-3](?!\/)[^\s<>#()"'[\]{},|]+\)?/gu,
							'',
						),
					);
					for (const [, target] of localText.matchAll(
						/\[\[(?<target>[^\]\r\n|]+)(?:\|[^\]\r\n]*)?\]\]/gu,
					))
						mark(target, path);
					markNames(localText, used);
				}
			}
		}
		validate();

		return { hashes, unused: attachments.filter((file) => !used.has(file.path)), validate };
	}

	private getOpenDocuments() {
		const editors = new Map<TextFileView, { file: TFile; text: string }>();
		this.app.workspace.iterateAllLeaves(({ view }) => {
			if (view instanceof TextFileView && view.file && isDocument(view.file.path))
				editors.set(view, { file: view.file, text: view.getViewData() });
		});
		return editors;
	}
}

function searchableText(file: TFile, text: string): string {
	// Decode JSON/YAML scalars through public parsers, including Canvas/Bases.
	const strings = [text];
	if (file.extension === 'canvas')
		visitPropertyStrings(JSON.parse(text), (item) => strings.push(item));
	if (file.extension === 'base')
		visitPropertyStrings(parseYaml(text), (item) => strings.push(item));
	return strings.join('\n').replaceAll(String.raw`\/`, '/');
}

function decodeEscapes(text: string): string {
	return text.replaceAll(/(?:%[\da-f]{2})+/giu, (encoded) => {
		try {
			return decodeURIComponent(encoded);
		} catch {
			return encoded;
		}
	});
}

export default function createUnusedAttachmentScanner(app: App, guard: () => void) {
	const scanner = new AttachmentScanner(app, guard);
	scanner.load();
	return scanner;
}

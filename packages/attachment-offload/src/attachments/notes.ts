import { getFrontMatterInfo, MarkdownView, parseYaml, stringifyYaml } from 'obsidian';
import { findNoteReferences } from './references';
import { sameFile, snapshotFile } from '../storage/file-snapshot';
import type { App, CachedMetadata, MetadataCache, TFile } from 'obsidian';
import type { Replacement } from './service';

export type NoteContext = { app: App; signal: AbortSignal; guard: () => void };
export type NoteSnapshot = ReturnType<typeof snapshotFile> & {
	text: string;
	references: ReturnType<typeof findNoteReferences>;
};

function sourceViewsFor(app: App, file: TFile): Array<MarkdownView> {
	return app.workspace
		.getLeavesOfType('markdown')
		.flatMap(({ view }) =>
			view instanceof MarkdownView && view.file === file && view.getMode() === 'source'
				? [view]
				: [],
		);
}

export async function readNote(
	ctx: NoteContext,
	file: TFile,
	options: {
		text?: string;
		metadataDeadline: number;
	},
): Promise<NoteSnapshot> {
	const { app, signal, guard } = ctx;
	const { vault, metadataCache } = app;
	guard();
	const [editorText, ...otherTexts] = sourceViewsFor(app, file).map((view) =>
		view.editor.getValue(),
	);
	if (otherTexts.some((text) => text !== editorText))
		throw new Error(`서로 다른 편집 내용이 열린 노트입니다: ${file.path}`);

	const snapshot = snapshotFile(file);
	const text = options.text ?? (await vault.read(file));
	guard();
	if (!sameFile(vault, snapshot))
		throw new Error(`작업 중 노트가 변경되었습니다: ${snapshot.path}`);
	if (editorText !== undefined && editorText !== text)
		throw new Error(`편집 중인 노트를 저장한 뒤 다시 실행하세요: ${snapshot.path}`);
	const cache =
		metadataCache.getFileCache(file) ??
		(text.trim()
			? await waitForMetadata(metadataCache, snapshot, text, {
					deadline: options.metadataDeadline,
					signal,
				})
			: {});
	const note = { ...snapshot, references: findNoteReferences(text, cache), text };
	validateNote(ctx, note);
	return note;
}

function waitForMetadata(
	metadataCache: MetadataCache,
	{ file, path }: ReturnType<typeof snapshotFile>,
	text: string,
	{ signal, deadline }: { signal: AbortSignal; deadline: number },
): Promise<CachedMetadata> {
	return new Promise<CachedMetadata>((resolve, reject) => {
		const remaining = deadline - Date.now();
		const timeout = () =>
			reject(new Error(`노트의 메타데이터를 기다리는 중입니다. 다시 실행하세요: ${path}`));
		if (remaining <= 0) return timeout();
		const finish = () => {
			clearTimeout(timer);
			metadataCache.offref(changed);
			signal.removeEventListener('abort', abort);
		};
		const changed = metadataCache.on('changed', (current, value, cache) => {
			if (current !== file || value !== text) return;
			finish();
			resolve(cache);
		});
		const abort = () => {
			finish();
			reject(new DOMException('첨부 파일 작업이 취소되었습니다.', 'AbortError'));
		};
		const timer = setTimeout(() => {
			finish();
			timeout();
		}, remaining);
		signal.addEventListener('abort', abort, { once: true });
		if (signal.aborted) abort();
	});
}

export function validateNote({ app, guard }: NoteContext, note: NoteSnapshot) {
	guard();
	const views = sourceViewsFor(app, note.file);
	if (!sameFile(app.vault, note) || views.some((view) => view.editor.getValue() !== note.text))
		throw new Error(`작업 중 노트가 변경되었습니다: ${note.path}`);
	return views;
}

export async function updateNote(
	ctx: NoteContext,
	note: NoteSnapshot,
	replacements: Array<Replacement>,
) {
	const validate = () => {
		const views = validateNote(ctx, note);
		for (const replacement of replacements) replacement.validate();
		return views;
	};
	const [view] = validate();
	const changes = replacements
		.filter(({ reference }) => !reference.property)
		.map(({ reference, value }) => ({
			end: reference.end,
			raw: reference.raw,
			start: reference.start,
			value,
		}));
	const properties = replacements.filter(({ reference }) => reference.property);
	if (properties.length) {
		const info = getFrontMatterInfo(note.text);
		const frontmatter: unknown = parseYaml(info.frontmatter);
		for (const { reference, value } of properties) {
			let parent = frontmatter;
			const path = reference.property;
			const key = path?.at(-1);
			if (!path || key === undefined) throw new Error('노트 속성이 변경되었습니다.');
			for (const segment of path.slice(0, -1)) {
				if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, segment))
					throw new Error('노트 속성이 변경되었습니다.');
				parent = (parent as Record<string | number, unknown>)[segment];
			}
			if (
				!parent ||
				typeof parent !== 'object' ||
				!Object.hasOwn(parent, key) ||
				(parent as Record<string | number, unknown>)[key] !== reference.raw
			)
				throw new Error('노트 속성이 변경되었습니다.');
			(parent as Record<string | number, unknown>)[key] = value;
		}
		// Serialize YAML with Obsidian and commit body/properties in one atomic write.
		// A separate processFrontMatter call could leave only half the links updated.
		const newline = note.text.includes('\r\n') ? '\r\n' : '\n';
		changes.push({
			end: info.contentStart,
			raw: note.text.slice(0, info.contentStart),
			start: 0,
			value: `---${newline}${stringifyYaml(frontmatter).replaceAll(/\r?\n/gu, newline)}---${newline}`,
		});
	}
	changes.sort((a, b) => a.start - b.start);
	const chunks: Array<string> = [];
	let offset = 0;
	for (const change of changes) {
		if (
			change.start < offset ||
			change.end <= change.start ||
			change.end > note.text.length ||
			note.text.slice(change.start, change.end) !== change.raw
		)
			throw new Error('첨부 파일 참조 위치가 올바르지 않습니다.');
		chunks.push(note.text.slice(offset, change.start), change.value);
		offset = change.end;
	}
	chunks.push(note.text.slice(offset));
	const updated = chunks.join('');
	if (view && !properties.length) {
		view.editor.transaction({
			changes: changes.map(({ start, end, value }) => ({
				from: view.editor.offsetToPos(start),
				text: value,
				to: view.editor.offsetToPos(end),
			})),
		});
		if (view.editor.getValue() !== updated)
			throw new Error(`편집기에 첨부 파일 참조를 반영하지 못했습니다: ${note.path}`);
		await view.save();
		ctx.guard();
		return;
	}
	await ctx.app.vault.process(note.file, (current) => {
		validate();
		if (current !== note.text) throw new Error(`작업 중 노트가 변경되었습니다: ${note.path}`);
		return updated;
	});
	ctx.guard();
}

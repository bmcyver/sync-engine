import { assetUrlPath } from './references';
import type { App, TFile } from 'obsidian';
import type { AttachmentMetadata, AttachmentReference } from './references';

export function escapeLabel(text: string): string {
	return text.replaceAll(/[\\[\]]/gu, String.raw`\$&`);
}

function wikiLabel(label: string): string {
	const value = label.replaceAll(/\\(?<char>[\\[\]])/gu, '$<char>');
	if (/[[\]<>\p{Cc}]/u.test(value))
		throw new Error('위키 링크에 사용할 수 없는 표시 문구입니다.');
	return value;
}

// Keep existing Markdown escapes and quote nested brackets for the remote link scanner.
function markdownParts(raw: string) {
	const start = raw.startsWith('!') ? 2 : 1;
	let depth = 0;
	let label = '';
	for (const match of raw.slice(start).matchAll(/\\.|[^\\[\]]+|./gsu)) {
		const part = match[0];
		if (part === ']' && depth === 0) {
			const end = start + match.index;
			if (raw[end + 1] !== '(' || !raw.endsWith(')')) break;
			return { label: label.replaceAll(/\r?\n/gu, ' '), target: raw.slice(end + 2, -1) };
		}
		if (part === '[') depth++;
		if (part === ']') depth--;
		label += part === '[' || part === ']' ? escapeLabel(part) : part;
	}
	throw new Error('첨부 파일 Markdown 링크를 해석할 수 없습니다.');
}

export function localReference(raw: string, resolvedPath: string, property: boolean) {
	const embed = raw.startsWith('!');
	const wiki = /^!?\[\[(?<target>[^|\]\r\n]+)(?:\|(?<alias>[^\]\r\n]*))?\]\]$/u.exec(raw)?.groups;
	if (!wiki && (property || !/^!?\[/u.test(raw)))
		throw new Error('첨부 파일 참조를 해석할 수 없습니다.');
	const { label, target } = wiki
		? { label: escapeLabel(wiki.alias ?? ''), target: wiki.target }
		: markdownParts(raw);
	const destination = wiki
		? target
		: target
				.trim()
				.replace(/^<(?<url>[^>]+)>.*$/u, '$<url>')
				.replace(/\s+["'(].*$/u, '');
	const hash = destination.indexOf('#');
	const metadata: AttachmentMetadata = {
		alias: property ? wiki?.alias : undefined,
		resolvedPath,
		subpath: hash === -1 ? '' : destination.slice(hash),
		type: wiki ? (embed ? 1 : 0) : embed ? 3 : 2,
	};
	return { label, metadata };
}

export function remoteLabel(reference: AttachmentReference): string {
	if (reference.property) return '';
	const { label, target } = markdownParts(reference.raw);
	if (target !== reference.target) throw new Error('첨부 파일 URL이 일치하지 않습니다.');
	return label;
}

export default function restoreReference(
	app: App,
	file: TFile,
	source: string,
	{ metadata, label }: { metadata: AttachmentMetadata; label: string },
): string {
	const { type, subpath, alias } = metadata;
	const path = app.metadataCache.fileToLinktext(file, source, false);
	const prefix = type === 1 || type === 3 ? '!' : '';
	if (type === 0 || type === 1) {
		if (/[[\]<>|#]/u.test(path)) throw new Error('위키 링크에 사용할 수 없는 경로입니다.');
		const text = alias ?? wikiLabel(label);
		return `${prefix}[[${path}${subpath}${text && `|${text}`}]]`;
	}
	const fragment = subpath
		.replaceAll(/\s/gu, encodeURIComponent)
		.replaceAll('(', '%28')
		.replaceAll(')', '%29');
	return `${prefix}[${label}](${assetUrlPath(path)}${fragment})`;
}

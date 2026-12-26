import { getFrontMatterInfo, getLinkpath, normalizePath, parseYaml } from 'obsidian';
import { encodeHex } from '../../../shared/src/binary';
import { sha256 } from '../../../shared/src/crypto';
import type { Binary } from '@hesprs/sync-engine-sdk';
import type { CachedMetadata } from 'obsidian';

export type AttachmentReference = {
	target: string;
	raw: string;
	embed: boolean;
	wiki: boolean;
	start: number;
	end: number;
	property?: Array<string | number>;
};
export type AttachmentMetadata = {
	resolvedPath: string;
	type: 0 | 1 | 2 | 3;
	subpath: string;
	alias?: string;
};

export const ASSET_FOLDER = '.seio-assets';
// oxlint-disable-next-line eslint/no-control-regex -- Reject control characters in object keys.
const ASSET_PATTERN = /^\.seio-assets\/(?<hash>[a-f0-9]{64})(?:\.[^/\\\u0000-\u001F]+)?$/u;

export function isDocument(path: string): boolean {
	return ['md', 'canvas', 'base'].includes(attachmentExtension(path));
}

export function isRemoteReference(target: string): boolean {
	return /^[a-z][a-z\d+.-]*:/iu.test(target) || target.startsWith('//');
}

export function isReservedPath(path: string, configDir: string): boolean {
	return [configDir, ASSET_FOLDER].some((dir) => path === dir || path.startsWith(`${dir}/`));
}

export function referenceTarget({ target, wiki }: AttachmentReference): string {
	const path = getLinkpath(target);
	if (wiki) return path;
	try {
		return decodeURIComponent(path);
	} catch (error) {
		if (!(error instanceof URIError)) throw error;
		return path;
	}
}

// Obsidian owns Markdown parsing, including code blocks, aliases and embeds.
export function findNoteReferences(
	text: string,
	cache: CachedMetadata,
): Array<AttachmentReference> {
	const references: Array<AttachmentReference> = [];
	for (const reference of [...(cache.links ?? []), ...(cache.embeds ?? [])]) {
		const start = reference.position.start.offset;
		const end = reference.position.end.offset;
		if (text.slice(start, end) !== reference.original)
			throw new Error('노트의 메타데이터가 갱신 중입니다. 잠시 후 다시 실행하세요.');
		references.push({
			embed: reference.original.startsWith('!'),
			end,
			raw: reference.original,
			start,
			target: reference.link,
			wiki: /^!?\[\[/u.test(reference.original) && reference.original.endsWith(']]'),
		});
	}
	const info = getFrontMatterInfo(text);
	// Public metadata does not guarantee external-URL indexing. Recognize only
	// this module's emitted link syntax, rather than parsing Markdown ourselves.
	const tokens =
		/`+|<!--|%%|!?\[(?:\\.|[^\]\\\r\n])*\]\((?<target>https?:\/\/[^\s<>#()]+#seio=[0-3](?!\/)[^\s<>#()]+)\)/gu;
	tokens.lastIndex = info.contentStart;
	const excluded = (cache.sections ?? []).filter(
		({ type }) => type === 'code' || type === 'comment',
	);
	let token: RegExpExecArray | null;
	while ((token = tokens.exec(text))) {
		const start = token.index;
		let escape = start;
		while (escape > 0 && text[escape - 1] === '\\') escape--;
		if ((start - escape) % 2) continue;
		const section = excluded.find(
			({ position }) => position.start.offset <= start && start < position.end.offset,
		);
		if (section) {
			tokens.lastIndex = section.position.end.offset;
			continue;
		}
		if (token[0] === '<!--' || token[0] === '%%') {
			const delimiter = token[0] === '<!--' ? '-->' : '%%';
			const end = text.indexOf(delimiter, tokens.lastIndex);
			if (end === -1) break;
			tokens.lastIndex = end + delimiter.length;
			continue;
		}
		if (token[0].startsWith('`')) {
			const closing = new RegExp(`(?<!\`)\`{${token[0].length}}(?!\`)`, 'gu');
			closing.lastIndex = tokens.lastIndex;
			if (closing.test(text)) tokens.lastIndex = closing.lastIndex;
			continue;
		}
		if (
			references.some(
				(reference) => reference.start < tokens.lastIndex && reference.end > start,
			)
		)
			continue;
		const target = token.groups?.target;
		if (target === undefined) continue;
		references.push({
			embed: token[0].startsWith('!'),
			end: tokens.lastIndex,
			raw: token[0],
			start,
			target,
			wiki: false,
		});
	}
	if (info.exists) {
		let frontmatter: unknown;
		try {
			frontmatter = parseYaml(info.frontmatter);
		} catch (error) {
			throw new Error(
				`노트의 YAML 속성을 읽을 수 없습니다: ${error instanceof Error ? error.message : String(error)}`,
				{ cause: error },
			);
		}
		visitPropertyStrings(frontmatter, (raw, property) => {
			const wiki = /^!?\[\[(?<target>[^\]\r\n]+)\]\]$/u.exec(raw)?.groups?.target;
			if (
				wiki === undefined &&
				!/^https?:\/\/[^\s<>#()]+#seio=[0-3](?!\/)[^\s<>#()]+$/u.test(raw)
			)
				return;
			references.push({
				embed: raw.startsWith('!'),
				end: 0,
				property,
				raw,
				start: 0,
				target: wiki?.split('|')[0] ?? raw,
				wiki: wiki !== undefined,
			});
		});
	}
	return references;
}

export function visitPropertyStrings(
	value: unknown,
	visit: (value: string, path: Array<string | number>) => void,
	path: Array<string | number> = [],
	ancestors = new Set<object>(),
) {
	if (typeof value === 'string') visit(value, path);
	else if (value && typeof value === 'object' && !ancestors.has(value)) {
		ancestors.add(value);
		for (const [key, child] of Object.entries(value))
			visitPropertyStrings(
				child,
				visit,
				[...path, Array.isArray(value) ? Number(key) : key],
				ancestors,
			);
		ancestors.delete(value);
	}
}

function validateMetadata({ type, subpath, alias }: AttachmentMetadata) {
	if (
		(subpath && !/^#[^\\[\]<>|\p{Cc}]*$/u.test(subpath)) ||
		(alias !== undefined && (type > 1 || /[[\]<>\p{Cc}]/u.test(alias)))
	)
		throw new Error('잘못된 첨부 파일 복원 정보입니다.');
}

// Keep Unicode and directory separators readable in the Markdown source.
function encodePart(text: string): string {
	return text
		.replaceAll(/[\s\p{Cc}"#%&+,<=>?[\]\\`{|}]/gu, encodeURIComponent)
		.replaceAll('(', '%28')
		.replaceAll(')', '%29')
		.replaceAll("'", '%27');
}

export function encodeReference(metadata: AttachmentMetadata): string {
	validateMetadata(metadata);
	const { resolvedPath, type, subpath, alias } = metadata;
	const params: Array<string> = [];
	if (subpath)
		params.push(
			/^#page=\d+$/u.test(subpath) ? subpath.slice(1) : `subpath=${encodePart(subpath)}`,
		);
	if (alias !== undefined) params.push(`alias=${encodePart(alias)}`);
	const encoded = `${type}${encodePart(resolvedPath)}${params.length ? `?${params.join('&')}` : ''}`;
	if (encoded.length > 65_536) throw new Error('첨부 파일 복원 정보가 너무 큽니다.');
	return encoded;
}

/**
 * #seio={한 자리 유형}{보관함 경로} 뒤에 필요한 매개변수만 붙인다. 버전과 CRC는 없다.
 * 0 위키 링크, 1 위키 임베드, 2 Markdown 링크, 3 Markdown 임베드.
 * 예) #seio=1첨부/사진.png, #seio=3자료/문서.pdf?page=4
 * #page=N은 page=N으로, 다른 하위 경로는 #을 포함한 subpath 값으로 저장한다.
 * 본문 alt와 크기는 현재 링크에서 읽고, URL만 남는 YAML 속성만 alias를 쓴다.
 * 구분 문자와 공백은 퍼센트 인코딩하며, 필드를 나눈 뒤 한 번씩 디코딩한다.
 */
export function decodeReference(encoded: string): AttachmentMetadata {
	const invalid = '잘못된 첨부 파일 복원 정보입니다.';
	if (!encoded || encoded.length > 65_536) throw new Error(invalid);
	const type = Number(encoded[0]);
	if (type !== 0 && type !== 1 && type !== 2 && type !== 3) throw new Error(invalid);
	const [path, query, extra] = encoded.slice(1).split('?');
	if (!path || path.startsWith('/') || extra !== undefined || /[\s#()<>]/u.test(encoded))
		throw new Error(invalid);
	const metadata: AttachmentMetadata = {
		resolvedPath: decodeURIComponent(path),
		subpath: '',
		type,
	};
	if (query !== undefined)
		for (const param of query.split('&')) {
			const [key, raw, rest] = param.split('=');
			if (raw === undefined || rest !== undefined) throw new Error(invalid);
			const value = decodeURIComponent(raw);
			if (key === 'page' && !metadata.subpath && /^\d+$/u.test(value))
				metadata.subpath = `#page=${value}`;
			else if (key === 'subpath' && !metadata.subpath && value.startsWith('#'))
				metadata.subpath = value;
			else if (key === 'alias' && metadata.alias === undefined) metadata.alias = value;
			else throw new Error(invalid);
		}
	validateMetadata(metadata);
	return metadata;
}

export function attachmentPath(
	{ resolvedPath: path }: AttachmentMetadata,
	configDir: string,
): string {
	if (
		!path ||
		isRemoteReference(path) ||
		// oxlint-disable-next-line eslint/no-control-regex -- Reject control characters in vault paths.
		/[\\\u0000-\u001F]/u.test(path) ||
		path.split('/').some((part) => !part || part === '.' || part === '..') ||
		normalizePath(path) !== path ||
		isReservedPath(path, configDir) ||
		isDocument(path)
	)
		throw new Error('복원할 첨부 파일의 경로가 올바르지 않습니다.');
	return path;
}

export function attachmentExtension(path: string): string {
	const name = path.slice(path.lastIndexOf('/') + 1);
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

const contentTypes: Record<string, string> = {
	avif: 'image/avif',
	bmp: 'image/bmp',
	csv: 'text/csv',
	flac: 'audio/flac',
	gif: 'image/gif',
	gz: 'application/gzip',
	ico: 'image/x-icon',
	jpeg: 'image/jpeg',
	jpg: 'image/jpeg',
	json: 'application/json',
	jxl: 'image/jxl',
	m4a: 'audio/mp4',
	mov: 'video/quicktime',
	mp3: 'audio/mpeg',
	mp4: 'video/mp4',
	ogg: 'audio/ogg',
	pdf: 'application/pdf',
	png: 'image/png',
	svg: 'image/svg+xml',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	txt: 'text/plain',
	wav: 'audio/wav',
	webm: 'video/webm',
	webp: 'image/webp',
	zip: 'application/zip',
};

export function attachmentContentType(extension: string): string {
	return Object.hasOwn(contentTypes, extension)
		? contentTypes[extension]
		: 'application/octet-stream';
}

export function assetKey(hash: string, extension: string): string {
	return `${ASSET_FOLDER}/${hash}${extension ? `.${extension}` : ''}`;
}

export function assetHash(key: string): string | undefined {
	return ASSET_PATTERN.exec(key)?.groups?.hash;
}

export function assetUrlPath(key: string): string {
	return key
		.split('/')
		.map((part) => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29'))
		.join('/');
}

export async function hashAttachment(bytes: Binary): Promise<string> {
	return encodeHex(await sha256(bytes));
}

export function publicBase(value: string): string {
	const invalid = '올바른 첨부 파일 공개 URL을 설정하세요.';
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error(invalid);
	}
	if (
		!['https:', 'http:'].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw new Error(invalid);
	return url.href.replaceAll('(', '%28').replaceAll(')', '%29').replace(/\/+$/u, '');
}

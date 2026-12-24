import type { App, TFile } from 'obsidian';
import { isRemoteReference, referenceTarget } from './references';
import type { AttachmentReference } from './references';

export default function restoreReference(
	app: App,
	file: TFile,
	source: string,
	{ raw, reference }: { raw: string | null; reference: AttachmentReference },
): string {
	const wiki = raw && /^!?\[\[(?<target>[^[\]<>\r\n]+)\]\]$/u.exec(raw)?.groups?.target;
	const markdown =
		!reference.property &&
		raw &&
		/^!?\[(?:\\[\\[\]]|[^\\[\]<>\r\n])*\]\((?<target>[^\s<>()]+)\)$/u.exec(raw)?.groups?.target;
	const original = wiki || markdown;
	if (original && raw) {
		const target = wiki ? wiki.split('|')[0] : original;
		if (!isRemoteReference(target)) {
			const path = referenceTarget({ ...reference, target, wiki: Boolean(wiki) });
			if (path && !isRemoteReference(path)) {
				const resolved = app.metadataCache.getFirstLinkpathDest(path, source);
				if (resolved === file || (!resolved && path === file.path)) return raw;
			}
		}
	}
	if (reference.property) return `[[${app.metadataCache.fileToLinktext(file, source, false)}]]`;
	const link = app.fileManager.generateMarkdownLink(file, source);
	return reference.embed || (original && raw?.startsWith('!')) ? `!${link}` : link;
}

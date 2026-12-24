import { getStatus } from '../../../shared/src/error';
import S3Fs from '../../../s3/src/s3/fs';
import { PART_SIZE } from '../../../s3/src/s3/multipart';
import { sigv4Middleware } from '../../../s3/src/s3/sigv4';
import { digOriginal, request as nativeRequest } from '@hesprs/sync-engine-sdk';
import {
	attachmentContentType,
	attachmentExtension,
	assetHash,
	ASSET_FOLDER,
} from '../attachments/references';
import type { S3DB } from '../../../s3/src/index';
import type { S3Settings } from '../../../s3/src/validation';
import type {
	Binary,
	Context,
	Events,
	FileStat,
	Fs,
	Request,
	Stat,
	WrappedFs,
} from '@hesprs/sync-engine-sdk';

type AssetFsContext = Pick<Context, 'app' | 'remoteFsRegistry' | 'getRequest'> & { memoryDB: S3DB };

function customAssetFs(
	{ app, memoryDB }: AssetFsContext,
	settings: S3Settings,
	wrapRequest: (request: Request) => Request,
	cacheMaxAge: number,
): S3Fs {
	const { endpoint, bucket, region, accessKeyId, urlStyle } = settings;
	const secretAccessKey = app.secretStorage.getSecret(settings.secretAccessKey);
	const sessionToken =
		(settings.sessionToken.enabled
			? app.secretStorage.getSecret(settings.sessionToken.value)
			: undefined) ?? undefined;
	if (
		!endpoint ||
		!bucket ||
		!secretAccessKey ||
		(settings.sessionToken.enabled && !sessionToken)
	)
		throw new Error('첨부 파일 전용 S3 설정을 확인하세요.');
	const base = wrapRequest((url, params) => {
		const proxy = settings.proxyUrl;
		if (proxy.enabled) {
			const target = new URL(url);
			const address = new URL(proxy.value);
			url = `${address.protocol}//${address.host}${target.pathname}${target.search}`;
		}
		return nativeRequest(url, params);
	});
	const signed = sigv4Middleware(
		base,
		{ accessKeyId, region, secretAccessKey, service: 's3', sessionToken },
		memoryDB,
	);
	return new S3Fs({
		accessKeyId,
		bucket,
		endpoint,
		region,
		request: assetMetadataMiddleware(signed, cacheMaxAge),
		urlStyle,
	});
}

export function createAssetFs(
	ctx: AssetFsContext,
	{
		beforeDelete,
		cacheMaxAge,
		custom,
		guard,
	}: {
		beforeDelete?: () => void;
		cacheMaxAge: number;
		custom?: S3Settings;
		guard: () => void;
	},
) {
	guard();
	let listingExpired = false;
	const wrapRequest =
		(request: Request): Request =>
		async (url, params) => {
			// Let S3 abort an incomplete multipart upload after the operation is cancelled.
			if (params?.method === 'DELETE' && params.ignoreCancellation)
				return request(url, params);
			guard();
			if (listingExpired) throw new Error('원격 첨부 파일 목록 조회가 만료되었습니다.');
			if (params?.method === 'DELETE') beforeDelete?.();
			// S3 needs the initiation response to abort the upload if cancellation races it.
			// The operation guard still runs after the filesystem call completes.
			return request(url, params);
		};
	let fs: Fs;
	if (custom) fs = customAssetFs(ctx, custom, wrapRequest, cacheMaxAge);
	else {
		const entry = ctx.remoteFsRegistry.get('s3');
		if (!entry) throw new Error('S3 모듈을 활성화하세요.');
		// Guard every attempt, including retries, without changing other requests.
		const request = ctx.getRequest(wrapRequest(nativeRequest));
		fs = entry.instantiate(assetMetadataMiddleware(request, cacheMaxAge));
	}
	const run = async <T>(work: () => T | PromiseLike<T>): Promise<T> => {
		guard();
		const result = await work();
		guard();
		return result;
	};
	const keyForS3 = (key: string) => {
		if (!assetHash(key)) throw new Error(`첨부 파일 저장소 밖의 경로입니다: ${key}`);
		// S3's URL builder preserves percent escapes; these are literal filenames.
		return key.replaceAll('%', '%25');
	};
	return {
		delete: (key: string) => run(() => fs.delete(keyForS3(key))),
		exists: (key: string) => run(() => fs.exists(keyForS3(key))),
		list: async (signal: AbortSignal) => {
			signal.throwIfAborted();
			// Obsidian cannot interrupt a native request. Stop waiting for a stalled
			// read-only listing and prevent late responses from starting another page.
			let timer: ReturnType<typeof setTimeout>;
			let abort: () => void;
			const listing = new Promise<Array<Stat>>((resolve, reject) => {
				abort = () =>
					reject(new DOMException('첨부 파일 작업이 취소되었습니다.', 'AbortError'));
				signal.addEventListener('abort', abort, { once: true });
				const reset = () => {
					clearTimeout(timer);
					timer = setTimeout(() => {
						listingExpired = true;
						reject(
							new Error(
								'원격 첨부 파일 목록을 60초 동안 받지 못했습니다. S3 연결을 확인하세요.',
							),
						);
					}, 60_000);
				};
				reset();
				run(() =>
					fs.list(`${ASSET_FOLDER}/`, ({ completed }) => {
						guard();
						if (listingExpired)
							throw new Error('원격 첨부 파일 목록 조회가 만료되었습니다.');
						if (completed === 1) reset();
						return 'include';
					}),
				).then(resolve, reject);
			});
			return listing.finally(() => {
				clearTimeout(timer);
				signal.removeEventListener('abort', abort);
			});
		},
		read: (key: string) =>
			run(async () => {
				const encoded = keyForS3(key);
				if (fs instanceof S3Fs) return fs.read(encoded);
				const stat = await fs.stat(encoded);
				guard();
				if (stat.isDir) throw new Error('첨부 파일 경로가 폴더입니다.');
				return fs.read(encoded, stat);
			}),
		stat: (key: string) =>
			run(async () => {
				try {
					return { ...(await fs.stat(keyForS3(key))), key };
				} catch (error) {
					if (error === undefined || error === null || getStatus(error) !== 404)
						throw error;
				}
			}),
		write: (key: string, bytes: Binary, stat: FileStat) =>
			run(() => {
				const encoded = keyForS3(key);
				if (bytes.byteLength < PART_SIZE) return fs.write(encoded, bytes, stat);

				// Keep each binary body crossing Obsidian's mobile bridge at most one S3 part.
				let offset = 0;
				const stream = new ReadableStream<Binary>({
					pull(controller) {
						const part = bytes.subarray(offset, offset + PART_SIZE);
						controller.enqueue(part);
						offset += part.byteLength;
						if (offset === bytes.byteLength) controller.close();
					},
				});
				return fs.writeStream(encoded, stream, stat);
			}),
	};
}

export type AssetFs = ReturnType<typeof createAssetFs>;

function assetMetadataMiddleware(request: Request, cacheMaxAge: number): Request {
	return (url, params) => {
		if (params?.method !== 'PUT' && params?.method !== 'POST') return request(url, params);
		const { pathname, searchParams } = new URL(url);
		const setsObjectMetadata =
			params.method === 'PUT' ? !searchParams.has('uploadId') : searchParams.has('uploads');
		if (!setsObjectMetadata) return request(url, params);

		const key = decodeURIComponent(
			pathname.slice(pathname.lastIndexOf(`/${ASSET_FOLDER}/`) + 1),
		);
		if (!assetHash(key)) return request(url, params);
		const headers = Object.fromEntries(
			Object.entries(params.headers ?? {}).filter(
				([name]) => !['content-type', 'cache-control'].includes(name.toLowerCase()),
			),
		);
		return request(url, {
			...params,
			headers: {
				...headers,
				'Cache-Control': `public, max-age=${cacheMaxAge}, immutable`,
				'Content-Type': attachmentContentType(attachmentExtension(key)),
			},
		});
	};
}

export function sharesAssetBucket(primary: S3Settings, assets: S3Settings): boolean {
	if (!primary.endpoint || !primary.bucket || primary.bucket !== assets.bucket) return false;
	try {
		const endpoint = (settings: S3Settings) => {
			const url = new URL(settings.endpoint);
			const path =
				settings.urlStyle === 'virtualHosted' ? '' : url.pathname.replace(/\/+$/u, '');
			return url.origin + path;
		};
		return endpoint(primary) === endpoint(assets);
	} catch {
		return false;
	}
}

export function registerAssetExclusion(
	ctx: Pick<Context, 'on' | 'registerRemoteFsWrapper'>,
	usesBucketRoot: () => boolean,
) {
	const planning = ctx.on('syncInitialized', ({ excludePaths }: Events['syncInitialized']) => {
		if (usesBucketRoot()) excludePaths(isAsset);
	});
	// Filter physical objects before S3 prefixing, encryption and asymmetric storage.
	const remote = ctx.registerRemoteFsWrapper({
		apply: (fs) => {
			if (usesBucketRoot() && digOriginal(fs) instanceof S3Fs) return excludeAssets(fs);
		},
		priority: 6297,
	});
	return () => {
		planning();
		remote();
	};
}

export function isAsset(key: string): boolean {
	const path = key.startsWith('/') ? key.slice(1) : key;
	return path === ASSET_FOLDER || path.startsWith(`${ASSET_FOLDER}/`);
}

function excludeAssets(original: Fs): WrappedFs {
	return {
		delete: original.delete.bind(original),
		exists: original.exists.bind(original),
		getUid: original.getUid.bind(original),
		async list(key, reporter) {
			if (isAsset(key)) return [];
			const stats = await original.list(key, (progress) =>
				isAsset(progress.current) ? 'exclude' : reporter(progress),
			);
			return stats.filter((stat) => !isAsset(stat.key));
		},
		mkdir: original.mkdir.bind(original),
		move: original.move.bind(original),
		original,
		read: original.read.bind(original),
		readStream: original.readStream.bind(original),
		stat: original.stat.bind(original),
		write: original.write.bind(original),
		writeStream: original.writeStream.bind(original),
	};
}

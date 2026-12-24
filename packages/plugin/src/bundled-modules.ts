import Encryption from '../../encryption/src/index';
import S3 from '../../s3/src/index';
import SmartMerge from '../../smart-merge/src/index';
import AttachmentOffload from '../../attachment-offload/src/index';
import type { ModuleCtor, ModuleMeta } from './modules/Extensibility';

export const BUNDLED_SOURCE = 'sync-engine:bundled';

export type BundledModule = {
	ctor: ModuleCtor;
	meta: ModuleMeta;
};

// This registry is the only runtime module source. Never load constructors from files or URLs.
export const bundledModules: ReadonlyMap<string, BundledModule> = new Map([
	[
		'encryption',
		{
			ctor: Encryption as ModuleCtor,
			meta: {
				description: 'Client-side encrypt vault files before uploading to backend.',
				icon: 'key-round',
				id: 'encryption',
				integrity: '',
				main: '',
				name: 'Encryption',
				readme: 'https://sync.consensia.cc/deep-dive/modules/encryption',
				version: '1.0.4',
				minPluginVersion: '3.5.0',
			},
		},
	],
	[
		's3',
		{
			ctor: S3 as ModuleCtor,
			meta: {
				description: 'S3 and S3-compatible backend support.',
				icon: 'server',
				id: 's3',
				integrity: '',
				main: '',
				name: 'S3',
				readme: 'https://sync.consensia.cc/deep-dive/modules/s3',
				version: '1.0.3',
				minPluginVersion: '3.4.3',
			},
		},
	],
	[
		'smart-merge',
		{
			ctor: SmartMerge as ModuleCtor,
			meta: {
				description:
					'Smart merge conflict resolve strategy that applies recursive three-way merge.',
				icon: 'combine',
				id: 'smart-merge',
				integrity: '',
				main: '',
				name: 'Smart Merge',
				readme: 'https://sync.consensia.cc/deep-dive/modules/smart-merge',
				version: '1.1.2',
				minPluginVersion: '3.4.0',
			},
		},
	],
	[
		'attachment-offload',
		{
			ctor: AttachmentOffload as ModuleCtor,
			meta: {
				id: 'attachment-offload',
				name: 'S3 Attachment Offload',
				version: '0.0.1',
				minPluginVersion: '3.2.0',
				description: 'Public Garage attachment storage using the existing S3 module.',
				icon: 'paperclip',
				integrity: '',
				main: '',
			},
		},
	],
]);

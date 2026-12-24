import { settingEntry, validateOnType } from '@hesprs/sync-engine-sdk';
import { formatTime, parseTime } from '../../plugin/src/utils/unit-converter';
import { publicBase } from './attachments/references';
import type { CallableOrObjectTree, Context, Translate } from '@hesprs/sync-engine-sdk';
import type { AttachmentOffloadTranslations } from './i18n';
import type { S3Settings } from '../../s3/src/validation';
import s3Setting from '../../s3/src/setting';

export type AttachmentOffloadSettings = {
	publicBaseUrl: string;
	cacheMaxAge: number;
	useCustomS3: boolean;
	customS3: S3Settings;
};

function formatCacheMaxAge(seconds: number): string {
	const formatted = formatTime(seconds * 1000);
	return parseTime(formatted) === seconds * 1000 ? formatted : `${seconds} s`;
}

export default function attachmentOffloadSetting(
	ctx: Context & { translate: Translate<AttachmentOffloadTranslations> },
	settings: AttachmentOffloadSettings,
): CallableOrObjectTree {
	const custom = s3Setting(ctx, settings.customS3) as Record<number, CallableOrObjectTree>;
	const customFields = Object.entries(custom[604] ?? {}).filter(([key]) => key !== '8000');
	const translate = ctx.translate as Translate<AttachmentOffloadTranslations>;
	return {
		1357: settingEntry(
			(self) => ({
				heading: 'S3 Attachment Offload',
				items: Object.entries(self)
					.filter(([key]) => Number(key) < 10_000 || settings.useCustomS3)
					.map(([, node]) => node(node) as never),
				type: 'group',
			}),
			{
				100: settingEntry(() => ({
					desc: translate('attachmentOffloadCustomS3Description'),
					name: translate('attachmentOffloadCustomS3'),
					render: (setting) => {
						setting.addToggle((toggle) =>
							toggle.setValue(settings.useCustomS3).onChange((value) => {
								settings.useCustomS3 = value;
								void ctx.saveSettings();
								ctx.rerenderSettingTab();
							}),
						);
					},
				})),
				200: settingEntry(() => ({
					desc: translate('attachmentOffloadPublicUrlDescription'),
					name: translate('attachmentOffloadPublicUrl'),
					render: (setting) => {
						setting.addText((text) => {
							text.setValue(settings.publicBaseUrl);
							validateOnType<string>({
								immediate: true,
								onSave: (value) => {
									settings.publicBaseUrl = value;
									void ctx.saveSettings();
								},
								parse: (value) => {
									if (!value.trim()) return '';
									try {
										return publicBase(value.trim());
									} catch {
										// Leave the saved URL in place while the input is invalid.
									}
								},
								text,
							});
						});
					},
				})),
				300: settingEntry(() => ({
					desc: translate('attachmentOffloadCacheDurationDescription'),
					name: translate('attachmentOffloadCacheDuration'),
					render: (setting) => {
						setting.addText((text) => {
							text.setValue(formatCacheMaxAge(settings.cacheMaxAge));
							validateOnType<number>({
								format: formatCacheMaxAge,
								onSave: (value) => {
									settings.cacheMaxAge = value;
									void ctx.saveSettings();
								},
								parse: (value) => {
									const duration = parseTime(
										value.trim().replace(/days?$/iu, 'd'),
									);
									if (duration === undefined) return;
									const seconds = Math.floor(duration / 1000);
									if (Number.isSafeInteger(seconds)) return seconds;
								},
								text,
							});
						});
					},
				})),
				...Object.fromEntries(
					customFields.map(([key, value]) => [Number(key) + 10_000, value]),
				),
			},
		),
	};
}

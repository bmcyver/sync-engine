import { setIcon, setTooltip, ToggleComponent } from 'obsidian';
import { createEffect, Show } from 'solid-js';
import type { AugmentedModuleMeta } from '@/modules/Extensibility';
import type { MaybePromise } from '@/types';
import { BUNDLED_SOURCE } from '@/modules/Extensibility';
import type { ModuleManagementContext, PendingAction } from './index';

export default function Card(props: {
	ctx: Pick<ModuleManagementContext, 'disableModule' | 'enableModule' | 'translate'>;
	installedMeta?: AugmentedModuleMeta;
	isLoaded: boolean;
	module: AugmentedModuleMeta;
	pendingAction?: PendingAction;
	runAction: (action: PendingAction, op: () => MaybePromise<void>) => void;
}) {
	const isInstalled = () => props.installedMeta !== undefined;
	const busy = () => props.pendingAction !== undefined;
	const isBundled = () => props.module.source === BUNDLED_SOURCE;
	const versionLabel = () => `v${props.module.version}`;

	return (
		<div class="se-flex se-min-h-40 se-flex-col se-gap-3 se-rounded-[--radius-s] se-border se-border-[--background-modifier-border] se-px-4 se-py-3 se-bg-[--background-primary-alt]">
			<div class="se-flex se-items-start se-justify-between se-gap-3">
				<div class="se-flex se-min-w-0 se-text-base se-font-semibold se-text-[--text-normal] se-break-words">
					<span
						class="se-flex se-items-center se-mr-2"
						ref={(el) => setIcon(el, props.module.icon)}
					/>
					{props.module.name}
				</div>
				<div class="se-flex-shrink-0 se-text-xs se-text-[--text-faint]">
					{versionLabel()}
				</div>
			</div>

			<div class="se-flex se-flex-1 se-flex-col se-gap-2">
				<div class="se-flex se-flex-wrap se-gap-2">
					<Show when={isBundled()}>
						<span class="flair se-m-0 se-prominent">
							{props.ctx.translate('bundled')}
						</span>
					</Show>
					<Show when={isInstalled()}>
						<span class="flair se-m-0">{props.ctx.translate('installed')}</span>
					</Show>
				</div>
				<div class="se-flex-1 se-text-sm se-text-[--text-muted] se-break-words">
					{props.module.description}
				</div>
			</div>

			<div class="se-flex se-items-center se-justify-end se-gap-2">
				<Show when={props.module.readme}>
					<a
						class="clickable-icon se-rounded-md se-p-1"
						href={props.module.readme}
						ref={(ref) => {
							setIcon(ref, 'book-open-text');
							setTooltip(ref, props.ctx.translate('openReadme'));
						}}
					/>
				</Show>
				<Show when={isInstalled()}>
					<EnableToggle
						disabled={busy()}
						enabled={props.isLoaded}
						translate={props.ctx.translate}
						onEnable={() =>
							props.runAction('enable', () => props.ctx.enableModule(props.module.id))
						}
						onDisable={() =>
							props.runAction('disable', () =>
								props.ctx.disableModule(props.module.id),
							)
						}
					/>
				</Show>
			</div>
		</div>
	);
}

function EnableToggle(props: {
	disabled: boolean;
	enabled: boolean;
	translate: ModuleManagementContext['translate'];
	onEnable: () => void;
	onDisable: () => void;
}) {
	let toggleEl: HTMLDivElement;
	let toggle: ToggleComponent;

	createEffect(() => {
		if (toggle.getValue() !== props.enabled) toggle.setValue(props.enabled);
		toggle.setDisabled(props.disabled);
		setTooltip(
			toggleEl,
			props.enabled ? props.translate('disableModule') : props.translate('enableModule'),
		);
	});

	return (
		<div
			class="se-flex se-items-center"
			ref={(el) => {
				toggleEl = el;
				toggle = new ToggleComponent(el)
					.setValue(props.enabled)
					.setDisabled(props.disabled)
					.onChange((value) => {
						if (value) props.onEnable();
						else props.onDisable();
					});
			}}
		/>
	);
}

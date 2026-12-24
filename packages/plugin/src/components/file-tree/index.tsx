import ConfirmBody from '../sync-view/ConfirmBody';
import { createEffect, createSignal, untrack } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import { render } from 'solid-js/web';
import type { SyncViewTranslations } from '../sync-view';
import type { SelectionApi, SyncEntryState } from '../sync-view/types';
import type { Translate } from '@/modules/I18n';
import type { SyncStats } from '@/modules/SyncView';
import type { Task } from '@/sync';

export type AttachmentSyncAction = { label: string; run: () => void };

export type SyncPanel = {
	sync: SyncStats;
	stage: SyncEntryState;
	subtitle: string;
	current?: string;
	element?: HTMLElement;
	renderDetails?: () => HTMLElement;
	cancel?: () => void;
	confirm?: () => void;
	selection?: SelectionApi;
};

// Keep module history scoped to the engine's store without changing its sync logs.
function createPanels(syncs: Record<string, SyncStats>) {
	const [attachmentSync, setAttachmentSync] = createSignal<AttachmentSyncAction>();
	const [entries, setEntries] = createStore<Record<string, SyncPanel>>({});
	const getSync = (id: string) => entries[id]?.sync ?? syncs[id];
	return {
		attachmentSync,
		entries,
		getSync,
		listIds: () => {
			const keys = Object.keys(syncs);
			const extra = Object.keys(entries);
			if (!extra.length) return keys;
			return untrack(() =>
				[...extra.reverse(), ...keys].sort(
					(a, b) => getSync(b).started - getSync(a).started,
				),
			);
		},
		remove: (id: string) =>
			setEntries(
				produce((draft) => {
					delete draft[id];
				}),
			),
		setAttachmentSync,
		update: (panel: SyncPanel) =>
			setEntries(
				produce((draft) => {
					const replacing = Object.hasOwn(draft, panel.sync.id);
					draft[panel.sync.id] = panel;
					if (replacing) return;
					const ids = Object.keys(draft);
					if (ids.length > 100) delete draft[ids[0]];
				}),
			),
	};
}
const panels = new WeakMap<object, ReturnType<typeof createPanels>>();
export function getSyncPanels(syncs: Record<string, SyncStats>) {
	let value = panels.get(syncs);
	if (!value) {
		value = createPanels(syncs);
		panels.set(syncs, value);
	}
	return value;
}

type FileOperation = 'upload' | 'download' | 'removeLocal' | 'removeRemote';
export function mountFileSelection(
	el: HTMLElement,
	operations: Map<string, FileOperation>,
	translate: Translate<SyncViewTranslations>,
	onSelectionChange?: (count: number) => void,
) {
	// Only display fields are read. These rows never enter the sync executor.
	const tasks = Array.from(operations, ([key, name]) => ({
		key,
		local: { isDir: false },
		name,
		remote: { isDir: false },
	})) as Array<Task>;
	let api!: SelectionApi;
	const unmount = render(
		() => (
			<ConfirmBody
				registerSelection={(selection) => {
					api = selection;
					if (onSelectionChange)
						createEffect(() => onSelectionChange(selection.selectedCount()));
				}}
				tasks={tasks}
				translate={translate}
				unregisterSelection={() => {}}
			/>
		),
		el,
	);
	return {
		api,
		getSelectedPaths: () => new Set(api.getState().selected.map(({ key }) => key)),
		unmount,
	};
}

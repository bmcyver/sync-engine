import ConfirmBody from '../sync-view/ConfirmBody';
import { createEffect, untrack } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { render } from 'solid-js/web';
import type { SyncViewTranslations } from '../sync-view';
import type { SelectionApi, SyncEntryState } from '../sync-view/types';
import type { SyncOutcome, SyncStats, Task, TaskResult, Translate } from '@hesprs/sync-engine-sdk';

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
	const [entries, setEntries] = createStore<Partial<Record<string, SyncPanel>>>({});
	const getSync = (id: string) => entries[id]?.sync ?? syncs[id];
	return {
		attachmentSync: undefined as (() => void) | undefined,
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
		start(trigger: string) {
			const id = `attachment-offload-${crypto.randomUUID()}`;
			const sync: SyncStats = { id, started: Date.now(), trigger };
			const update = (panel: Omit<SyncPanel, 'sync'>, stats = sync) => {
				if (!entries[id]) {
					const ids = Object.keys(entries);
					if (ids.length >= 100) setEntries(ids[0], undefined);
				}
				// Entry holds the initial SyncStats proxy throughout the run.
				setEntries(id, reconcile({ ...panel, sync: stats }));
			};
			return {
				finish(
					outcome: SyncOutcome,
					subtitle: string,
					results?: Array<TaskResult>,
					renderDetails?: () => HTMLElement,
				) {
					const stage = outcome instanceof Error ? 'failed' : outcome;
					const stats: SyncStats = { ...sync, ended: Date.now(), outcome };
					if (results) {
						const tasks: Record<string, TaskResult> = {};
						for (const task of results) tasks[`${task.name}~${task.key}`] = task;
						stats.tasks = tasks;
					}
					update({ renderDetails, stage, subtitle }, stats);
				},
				remove: () => setEntries(id, undefined),
				update,
			};
		},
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

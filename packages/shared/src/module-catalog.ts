import modules from '../../../modules.json' with { type: 'json' };

type ModuleMeta = Partial<
	Record<'name' | 'icon' | 'description' | 'source' | 'version' | 'readme', string>
> & { id: string };

// Build-time metadata only; runtime constructors come from bundled-modules.ts.
export default modules.map((module): ModuleMeta => ({
	...module,
	source: 'sync-engine:bundled',
}));

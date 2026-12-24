import { writeFile } from 'node:fs/promises';
import man from '../manifest.json' with { type: 'json' };
import pkg from '../packages/plugin/package.json' with { type: 'json' };
import versions from '../versions.json' with { type: 'json' };

const { version, minAppVersion } = man;

(versions as Record<string, string>)[version] = minAppVersion;
pkg.version = version;

await Promise.all([
	writeFile('versions.json', `${JSON.stringify(versions, undefined, '\t')}\n`),
	writeFile('packages/plugin/package.json', `${JSON.stringify(pkg, undefined, '\t')}\n`),
]);

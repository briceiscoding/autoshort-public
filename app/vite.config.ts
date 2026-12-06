import {readFileSync, existsSync} from 'node:fs';
import {resolve} from 'node:path';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

const root = resolve(import.meta.dirname, '..');
const config = {
	...JSON.parse(readFileSync(resolve(root, 'config.json'), 'utf-8')),
	...(existsSync(resolve(root, 'config.local.json')) ? JSON.parse(readFileSync(resolve(root, 'config.local.json'), 'utf-8')) : {}),
};
const backend = `http://127.0.0.1:${config.backendPort}`;
const kit = resolve(import.meta.dirname, 'src/composition/kit');
const projects = resolve(root, config.projectsRoot);

export default defineConfig({
	plugins: [react()],
	resolve: {
		alias: {
			// Kit for hand-written diagrams (projects/<slug>/diagrams/*.tsx, escape hatch).
			'@kit/schema': resolve(kit, 'schema.tsx'),
			'@kit/types': resolve(kit, 'types.ts'),
			'@kit/theme': resolve(kit, 'theme.ts'),
			// Kit of the YouTube 16:9 style components (theme/landscape/components/*.tsx).
			'@kit/format': resolve(kit, 'format.ts'),
		},
		dedupe: ['react', 'react-dom', 'remotion', 'roughjs', 'path-data-parser'],
	},
	server: {
		host: '127.0.0.1',
		port: config.frontendPort,
		strictPort: true,
		fs: {allow: [root, projects]},
		// The backend saves the theme files (Styles: Save as default, My presets) and the editor reads the theme from the
		// API: a save must not hot-reload the page (that reset the selection to the Captions tab).
		watch: {ignored: ['**/theme/theme.json', '**/theme/theme.landscape.json']},
		proxy: {'/api': backend, '/media': backend, '/library': backend, '/style-files': backend},
	},
});

import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
	viteConfig,
	defineConfig({
		test: {
			name: 'db',
			environment: 'node',
			include: ['src/**/*.contract.test.ts'],
			testTimeout: 30_000,
			hookTimeout: 60_000
		},
		resolve: {
			conditions: ['browser']
		}
	})
);

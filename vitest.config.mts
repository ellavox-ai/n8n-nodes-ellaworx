import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';

/**
 * `n8n-workflow` resolves to its CommonJS build: that is what n8n `require`s,
 * and its ESM build uses extensionless imports that Node will not load.
 */
export default defineConfig({
	resolve: {
		alias: [
			{
				find: /^n8n-workflow$/,
				replacement: createRequire(import.meta.url).resolve('n8n-workflow'),
			},
		],
	},
	test: {
		include: ['__tests__/unit/**/*.test.ts'],
		exclude: ['**/node_modules/**', '**/dist/**'],
		environment: 'node',
	},
});

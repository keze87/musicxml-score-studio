// Configuración de ESLint en modo estricto para Vue 3, TypeScript y Prettier.
// Se ejecuta con `npm run lint`.
import js from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import pluginVue from 'eslint-plugin-vue';
import globals from 'globals';
import typescriptEslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

export default [
	{ ignores: ['dist/**', 'node_modules/**', 'legacy/**', 'playwright-report/**', 'test-results/**'] },
	js.configs.recommended,
	...typescriptEslint.configs.recommended,
	...pluginVue.configs['flat/recommended'],
	{
		files: ['**/*.ts', '**/*.vue', '**/*.js'],
		languageOptions: {
			ecmaVersion: 'latest',
			sourceType: 'module',
			parser: vueParser,
			parserOptions: {
				parser: typescriptEslint.parser,
				extraFileExtensions: ['.vue'],
				sourceType: 'module',
			},
			globals: {
				...globals.browser,
				...globals.node,
			},
		},
		rules: {
			'@typescript-eslint/no-explicit-any': 'error',
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
			],
			'no-unused-vars': 'off',
			'vue/multi-word-component-names': 'off',
		},
	},
	{
		files: ['tests/**/*.ts'],
		rules: {
			'@typescript-eslint/no-explicit-any': 'off',
		},
	},
	eslintPluginPrettierRecommended,
];

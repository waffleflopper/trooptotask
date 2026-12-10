import { expect, it } from 'vitest';
import { scanUserVocabulary } from './user-vocabulary';

it('says Unit, Evaluations and two-factor wherever a user reads the words', () => {
	const root = new URL('..', import.meta.url).pathname;
	expect(scanUserVocabulary(root).map(({ file, text }) => ({ file, text }))).toEqual([]);
});

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PHONE_QUERY } from './is-mobile.svelte';

it('gives scripts the same phone rule as the md: and max-md: variants', () => {
	const css = readFileSync('src/app.css', 'utf8');
	const [width, shortTouch] = PHONE_QUERY.split(', ');

	expect(css).toContain(`@custom-variant max-md {\n\t@media ${PHONE_QUERY} {`);
	expect(css).toContain(`@custom-variant short-touch {\n\t@media ${shortTouch} {`);
	expect(css).toContain(`@custom-variant md {\n\t@media ${width.replace('<', '>=')} and (not ${shortTouch}) {`);
});

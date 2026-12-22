import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PHONE_QUERY, SHORT_TOUCH_QUERY } from './is-mobile.svelte';

it('gives scripts the same phone rule as the md: and max-md: variants', () => {
	const css = readFileSync('src/app.css', 'utf8');
	const shortTouch = SHORT_TOUCH_QUERY;
	const [width] = PHONE_QUERY.split(', ');

	expect(css).toContain(`@custom-variant max-md {\n\t@media ${PHONE_QUERY} {`);
	expect(css).toContain(`@custom-variant short-touch {\n\t@media ${shortTouch} {`);
	expect(css).toContain(`@custom-variant md {\n\t@media ${width.replace('<', '>=')} and (not ${shortTouch}) {`);
});

it('keeps the phone and rail blocks that read custom properties on the same rule', () => {
	const css = readFileSync('src/app.css', 'utf8');
	const shortTouch = SHORT_TOUCH_QUERY;

	expect(css).toContain(
		`\n@media ${PHONE_QUERY} {\n\t:root:has([data-phone-tab-bar]) {\n\t\t--tab-bar-height: 3.5rem;`
	);
	expect(css).toContain(`\n@media ${shortTouch} {\n\t:root:has([data-phone-tab-bar]) {\n\t\t--tab-bar-height: 0px;`);
});

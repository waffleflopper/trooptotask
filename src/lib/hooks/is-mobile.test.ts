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

it('shortens the header and places the header toolbars with the short-touch variant, not a copy of its query', () => {
	const css = readFileSync('src/app.css', 'utf8');
	const blocks = css.split('@variant short-touch {').slice(1);

	expect(blocks.some((block) => block.includes('\n\t:root {\n\t\t--header-height: calc(2.75rem + 1px);'))).toBe(true);
	expect(blocks.some((block) => block.includes("\n\t[data-header-toolbar='header'] {"))).toBe(true);
	expect(css.split(`@media ${SHORT_TOUCH_QUERY} {`).length - 1).toBe(
		// The variant itself, and the phone tab bar rail block.
		2
	);
});

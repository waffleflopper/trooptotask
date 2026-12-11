import { describe, expect, it } from 'vitest';
import { cn } from '$lib/utils.js';

describe('cn', () => {
	it('keeps text-display next to a text colour', () => {
		expect(cn('text-display', 'text-accent')).toBe('text-display text-accent');
	});

	it('lets text-display replace another font size', () => {
		expect(cn('text-sm', 'text-display')).toBe('text-display');
	});
});

import { describe, expect, it } from 'vitest';
import { equipmentChangeSchema, equipmentDraftSchema, movedIds, returnedSchema } from './taskingListsModel';

describe('equipment input', () => {
	it.each([
		['a quantity of zero', { name: 'Litters', quantity: 0, securedQuantity: 0 }],
		['a fractional quantity', { name: 'Litters', quantity: 1.5, securedQuantity: 0 }],
		['a secured count above the quantity', { name: 'Litters', quantity: 4, securedQuantity: 5 }],
		['a negative secured count', { name: 'Litters', quantity: 4, securedQuantity: -1 }],
		['a blank name', { name: '   ', quantity: 4, securedQuantity: 0 }]
	])('refuses %s', (_why, draft) => {
		expect(equipmentDraftSchema.safeParse(draft).success).toBe(false);
	});

	it('refuses a change that names nothing, or secures more than the quantity it states', () => {
		expect(equipmentChangeSchema.safeParse({}).success).toBe(false);
		expect(equipmentChangeSchema.safeParse({ quantity: 2, securedQuantity: 3 }).success).toBe(false);
		expect(equipmentChangeSchema.safeParse({ securedQuantity: 3 }).success).toBe(true);
	});

	it('refuses a change that returns more than it states as secured', () => {
		expect(equipmentChangeSchema.safeParse({ securedQuantity: 2, returnedQuantity: 3 }).success).toBe(false);
		expect(equipmentChangeSchema.safeParse({ securedQuantity: 3, returnedQuantity: 3 }).success).toBe(true);
		expect(equipmentChangeSchema.safeParse({ returnedQuantity: 9 }).success).toBe(true);
	});
});

describe('returned counts', () => {
	it.each([
		[4, 0, true],
		[4, 4, true],
		[4, 5, false],
		[4, -1, false],
		[4, 1.5, false]
	])('with 4 secured, a returned count of %s is %s', (secured, count, ok) => {
		expect(returnedSchema(secured).safeParse(count).success).toBe(ok);
	});
});

describe('movedIds', () => {
	it('swaps an item with its neighbour and refuses to move past either end', () => {
		expect(movedIds(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
		expect(movedIds(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
		expect(movedIds(['a', 'b', 'c'], 'a', -1)).toBeNull();
		expect(movedIds(['a', 'b', 'c'], 'c', 1)).toBeNull();
		expect(movedIds(['a', 'b', 'c'], 'missing', 1)).toBeNull();
	});
});

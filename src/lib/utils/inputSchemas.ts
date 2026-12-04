import { z } from 'zod';
import { isDateOnly } from './dates';

export const DATE_ONLY_MESSAGE = 'Use a valid date (YYYY-MM-DD)';

export const uuidSchema = z.guid({ error: 'Invalid ID' });

export function isUuid(value: unknown): value is string {
	return uuidSchema.safeParse(value).success;
}

export const dateOnlySchema = z.string({ error: DATE_ONLY_MESSAGE }).refine(isDateOnly, DATE_ONLY_MESSAGE);

export function issueMessage(error: z.ZodError): string {
	return [...new Set(error.issues.map((issue) => issue.message))].join('; ');
}

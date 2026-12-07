import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ICT_VALIDATION_METHODS } from '$features/critical-tasks/criticalTasks.types';

// Database half of these invariants: supabase/tests/invariants_database.sql.
const SCHEMA = readFileSync('supabase/current-schema.sql', 'utf8');
const quoted = (text: string) => [...text.matchAll(/'([^']*)'/g)].map((match) => match[1]);
const sorted = (values: readonly string[]) => [...new Set(values)].sort();

function enumValues(type: string): string[] {
	const body = new RegExp(`CREATE TYPE public\\.${type} AS ENUM \\(([^)]*)\\)`).exec(SCHEMA)?.[1];
	if (!body) throw new Error(`no enum ${type} in current-schema.sql`);
	return quoted(body);
}

describe('critical tasks database invariants the TypeScript relies on', () => {
	it('PROVEN: ict_tasks.validation_method (enum) allows exactly the values the TypeScript union names', () => {
		expect(sorted(enumValues('ict_validation_method'))).toEqual(sorted(ICT_VALIDATION_METHODS));
	});
});

process.env.PUBLIC_SUPABASE_URL = 'http://127.0.0.1:59999';
process.env.PUBLIC_SUPABASE_ANON_KEY = 'stryker-synthetic-anon';

export default {
	testRunner: 'vitest',
	mutate: ['src/features/calendar/utils/calendarRange.ts'],
	testFiles: [
		'src/features/calendar/utils/calendarRange.test.ts',
		'src/features/calendar/calendarRange.invariants.test.ts'
	],
	concurrency: 4,
	ignoreStatic: true,
	cleanTempDir: 'always',
	// `.claude/skills` is a symlink, which Stryker cannot copy into its sandbox. `.env*` holds real keys.
	ignorePatterns: ['.claude', '.env*', '.vercel', '.verification', '.worktrees', 'build', 'tmp', 'v2'],
	reporters: ['clear-text', 'html']
};

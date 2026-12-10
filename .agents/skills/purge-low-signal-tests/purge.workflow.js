export const meta = {
	name: 'purge-low-signal-tests',
	description: 'Haiku workers delete or trim low-signal tests, one batch of test files each',
	phases: [{ title: 'Purge', detail: 'one Haiku worker per batch', model: 'haiku' }]
};

const SCHEMA = {
	type: 'object',
	properties: {
		files: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					file: { type: 'string' },
					verdict: { type: 'string', enum: ['DELETED', 'TRIMMED', 'KEPT'] },
					testsBefore: { type: 'number' },
					testsAfter: { type: 'number' },
					categories: { type: 'array', items: { type: 'string' } },
					reason: { type: 'string' },
					verified: { type: 'boolean' }
				},
				required: ['file', 'verdict', 'testsBefore', 'testsAfter', 'reason', 'verified']
			}
		}
	},
	required: ['files']
};

const { root, criteria, batches } = args;

phase('Purge');
const results = await parallel(
	batches.map(
		(batch, i) => () =>
			agent(
				`Goal: delete every test in your batch that gives no clear, useful signal, so the suite runs faster and flakes less.

Working directory: ${root}. Run every command from there.

1. Read ${criteria} in full. It is your whole rulebook.
2. Your batch:
${batch.map((file) => `- ${file}`).join('\n')}
3. For each file: read it, apply the rules, then delete it, trim it or keep it.
4. Verify every trimmed file as the rules say. Deleted files need no run.
5. Return one entry per file: verdict, it/test case counts before and after, the rule letters you used, a one-line reason, and whether verification passed.`,
				{ label: `batch-${i}`, phase: 'Purge', schema: SCHEMA, model: 'haiku', effort: 'high' }
			)
	)
);

const missingBatches = results.flatMap((result, i) => (result ? [] : [i]));
const reports = results.map((result, i) => {
	const assigned = new Set(batches[i]);
	const byFile = new Map(
		(result?.files ?? []).filter((file) => assigned.has(file.file)).map((file) => [file.file, file])
	);
	return { files: [...byFile.values()], unreported: result ? batches[i].filter((file) => !byFile.has(file)) : [] };
});
const files = reports.flatMap((report) => report.files);
const unreported = reports.flatMap((report) => report.unreported);
const tally = { DELETED: 0, TRIMMED: 0, KEPT: 0 };
let before = 0;
let after = 0;
for (const file of files) {
	tally[file.verdict] += 1;
	before += file.testsBefore;
	after += file.testsAfter;
}
log(
	`${batches.length - missingBatches.length}/${batches.length} batches; ${JSON.stringify(tally)}; tests ${before} -> ${after}`
);
return { missingBatches, unreported, tally, before, after, files };

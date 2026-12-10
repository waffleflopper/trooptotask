import { readFileSync, globSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fail, RequestFailure } from '$lib/errors';
import type { SupabaseClient } from '$lib/server/database';
import { validateEnvironmentConfig } from '$lib/server/env';
import { selectAllSupabaseRows, SUPABASE_PAGE_SIZE } from '$lib/server/supabasePagination.server';
import { createSupabaseStorageAdapter } from '$lib/server/supabaseStorage';
import { sanitizeString, validateEmail } from '$lib/server/validation';
import { pdfOrPhotoFileProblem } from '$lib/storage/pdfOrPhotoFiles';
import { buildSensitiveFilePath, validateSensitivePdfFile } from '$lib/storage/sensitiveFiles';

const STORAGE_URL = 'https://project.supabase.co/storage/v1';
const MAX_TABLE_SIZE_COVERING_REMAINDER_CLASSES_AND_PAGE_EDGES = 3 * SUPABASE_PAGE_SIZE + 1;
const UNRESOLVED_PAGINATED_READS = [
	"src/features/organization/memberLabels.server.ts rpc('organization_member_labels'",
	"src/features/calendar/calendarCatalogPersistence.server.ts rpc('roster_pool_spans'",
	"src/features/calendar/taskings/taskingPersistence.server.ts rpc('list_calendar_event_tasking_summaries'",
	"src/features/calendar/taskings/staffing/availabilityGaps.server.ts rpc('calendar_tasking_availability_gaps'",
	'src/features/calendar/taskings/staffing/staffingPersistence.server.ts rpc(name',
	'src/features/calendar/taskings/taskingPersistence.server.ts builder passed in as query()'
];
const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'];
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function pagedTable(size: number) {
	const rows = Array.from({ length: size }, (_, index) => index);
	let calls = 0;
	const fetchPage = async (from: number, to: number) => {
		calls++;
		return { data: rows.slice(from, to + 1), error: null };
	};
	return { rows, fetchPage, calls: () => calls };
}

function storageWithSignedUrl(signedUrl: string): SupabaseClient {
	const real = createClient('https://project.supabase.co', 'anon-key').storage;
	return {
		storage: {
			from(bucket: string) {
				const api = real.from(bucket);
				api.createSignedUrl = async () => ({ data: { signedUrl }, error: null }) as never;
				return api;
			}
		}
	} as unknown as SupabaseClient;
}

describe('server boundary invariants', () => {
	it('PROVEN for every unchanging table of 0..3001 rows: selectAllSupabaseRows returns its pages joined in request order and stops at the first short page, so an exact multiple of 1,000 rows costs one extra empty read', async () => {
		for (let size = 0; size <= MAX_TABLE_SIZE_COVERING_REMAINDER_CLASSES_AND_PAGE_EDGES; size++) {
			const table = pagedTable(size);
			const result = await selectAllSupabaseRows(table.fetchPage);
			const rows = result.data ?? [];
			if (rows.length !== size || rows.some((row, index) => row !== index)) {
				expect.fail(`a ${size}-row table came back as ${rows.length} rows with a gap, duplicate or reorder`);
			}
			expect(table.calls()).toBe(Math.floor(size / SUPABASE_PAGE_SIZE) + 1);
		}
	});

	it('a failed page read never returns the rows read before it', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), async (pages, failAt) => {
				let page = 0;
				const result = await selectAllSupabaseRows(async (from, to) =>
					page++ === failAt
						? { data: null, error: { message: 'boom' } }
						: { data: Array.from({ length: page <= pages ? to - from + 1 : 3 }, () => 1), error: null }
				);
				if (failAt <= pages) expect(result).toMatchObject({ data: null, error: { message: 'boom' } });
				else expect(result.error).toBeNull();
			})
		);
	});

	it('INCONCLUSIVE: a paginated read shows .order( to the scanner or is one of the known unresolved sites', () => {
		const unresolved: string[] = [];
		for (const file of globSync('src/**/*.ts').filter((name) => !name.includes('.test.'))) {
			const source = readFileSync(file, 'utf8');
			for (const match of source.matchAll(/selectAllSupabaseRows\s*(?:<.*?>)?\s*\(/g)) {
				const call = source.slice(match.index, match.index + 1500);
				const fetchPage = call.slice(0, call.indexOf('.range(') === -1 ? 1500 : call.indexOf('.range('));
				if (fetchPage.includes('.order(') || fetchPage.includes('fetchPage: (from')) continue;
				const rpc = /\.rpc\(\s*('\w+'|\w+)/.exec(fetchPage)?.[1];
				unresolved.push(`${file} ${rpc ? `rpc(${rpc}` : `builder passed in as ${fetchPage.split('await ').at(-1)}`}`);
			}
		}
		const known = [...UNRESOLVED_PAGINATED_READS];
		const added = unresolved.filter((site) => {
			const at = known.indexOf(site);
			if (at === -1) return true;
			known.splice(at, 1);
			return false;
		});
		expect(added).toEqual([]);
	});

	it('storage remove sends each distinct path exactly once, in batches of at most 1000, and refuses a reply naming another object', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 0, max: 2600 }),
				fc.integer({ min: 1, max: 3000 }),
				fc.boolean(),
				async (count, spread, forge) => {
					const ids = Array.from({ length: count }, (_, index) => (index * 7919) % spread);
					const sent: string[][] = [];
					const client = {
						storage: {
							from: () => ({
								remove: async (batch: string[]) => {
									sent.push(batch);
									return {
										data: [...batch.map((name) => ({ name })), ...(forge ? [{ name: 'other' }] : [])],
										error: null
									};
								}
							})
						}
					} as unknown as SupabaseClient;
					const paths = ids.map((id) => `org/${id}`);
					const run = createSupabaseStorageAdapter(client).remove('bucket', paths);
					if (forge && paths.length > 0) {
						await expect(run).rejects.toThrow('Invalid deletion response');
						return;
					}
					await run;
					expect(sent.flat()).toEqual([...new Set(paths)]);
					expect(sent.every((batch) => batch.length <= 1000)).toBe(true);
				}
			),
			{ numRuns: 60 }
		);
	});

	it('createSignedUrl returns the genuine signed URL unchanged and refuses every forged one', async () => {
		const path = 'org-1/sign-in-rosters/r-1/scan.pdf';
		const genuine = `${STORAGE_URL}/object/sign/bucket/${path}?token=abc`;
		const forged: string[] = [genuine];
		for (const scheme of ['https://', 'http://', 'javascript:', '//', 'https://user:pw@'])
			for (const host of ['project.supabase.co', 'evil.example', 'project.supabase.co.evil.example'])
				for (const route of [
					'/storage/v1/object/sign/bucket/',
					'/storage/v1/object/sign/other/',
					'/storage/v1/object/public/bucket/'
				])
					for (const object of [path, `${path}/../../x.pdf`, 'org-2/x.pdf'])
						for (const query of ['?token=abc', '?token=', '?token=a&token=b', '', '?token=abc#frag'])
							forged.push(`${scheme}${host}${route}${object}${query}`);
		const check = async (signedUrl: string) => {
			const signing = createSupabaseStorageAdapter(storageWithSignedUrl(signedUrl)).createSignedUrl('bucket', path, 60);
			if (signedUrl === genuine) await expect(signing).resolves.toBe(genuine);
			else await expect(signing, signedUrl).rejects.toThrow('Storage createSignedUrl failed');
		};
		for (const signedUrl of forged) await check(signedUrl);
		await fc.assert(fc.asyncProperty(fc.webUrl({ withQueryParameters: true, withFragments: true }), check));
	});

	it('sanitizeString never exceeds its limit, never leads with whitespace and never keeps a whitespace run', () => {
		fc.assert(
			fc.property(fc.string({ unit: 'binary', maxLength: 60 }), fc.integer({ min: 1, max: 40 }), (input, max) => {
				const output = sanitizeString(input, max);
				expect(output.length).toBeLessThanOrEqual(max);
				expect(output).not.toMatch(/^\s|\s\s/);
			})
		);
	});

	it('sanitizeString output ends in no whitespace, holds only whole characters, and running it again changes nothing', () => {
		const text = fc
			.array(fc.constantFrom('a', 'b', ' ', '  ', '\t', '😀', 'é', 'e\u0301', '李'), { maxLength: 30 })
			.map((parts) => parts.join(''));
		fc.assert(
			fc.property(text, fc.integer({ min: 1, max: 40 }), (input, max) => {
				const output = sanitizeString(input, max);
				expect(output).toBe(output.trimEnd());
				expect(output.isWellFormed()).toBe(true);
				expect(output.length).toBeLessThanOrEqual(max);
				expect(sanitizeString(output, max)).toBe(output);
			})
		);
		expect(sanitizeString('ab cd', 3)).toBe('ab');
		expect(sanitizeString('a😀', 2)).toBe('a');
	});

	it('validateEmail accepts only addresses with one @ that fit the 254-character limit', () => {
		fc.assert(
			fc.property(
				fc.oneof(
					fc.emailAddress(),
					fc.string({ maxLength: 300 }),
					fc.emailAddress().map((email) => `x@${email}`),
					fc.emailAddress().map((email) => email.padStart(260, 'a'))
				),
				(email) => {
					if (!validateEmail(email)) return;
					expect(email.split('@')).toHaveLength(2);
					expect(email.length).toBeLessThanOrEqual(254);
				}
			)
		);
	});

	it('environment validation never repeats a configured value, so no secret reaches the startup log', () => {
		const names = [
			'PUBLIC_SUPABASE_URL',
			'PUBLIC_SUPABASE_ANON_KEY',
			'SUPABASE_SERVICE_ROLE_KEY',
			'RESEND_API_KEY',
			'RESEND_FROM_EMAIL',
			'RESEND_WEBHOOK_SECRET',
			'ACCOUNT_SETUP_SESSION_SECRET',
			'CRON_SECRET',
			'CLEANUP_SECRET',
			'APP_PUBLIC_ORIGIN',
			'PUBLIC_APP_ORIGIN',
			'PUBLIC_SITE_URL',
			'APP_PUBLIC_ORIGIN_ALLOWLIST'
		];
		const secret = fc.stringMatching(/^[a-z0-9]{12,20}$/).map((value) => `sk_${value}`);
		const env = fc.record(Object.fromEntries(names.map((name) => [name, fc.option(secret, { nil: undefined })])));
		fc.assert(
			fc.property(
				env,
				fc.constantFrom('production', 'development', 'test') as fc.Arbitrary<'production'>,
				(vars, mode) => {
					const { errors, warnings } = validateEnvironmentConfig({ mode, env: vars });
					for (const value of Object.values(vars).filter(Boolean)) {
						expect([...errors, ...warnings].join('\n')).not.toContain(value);
					}
				}
			)
		);
	});

	it('a production configuration missing any one required credential is refused for that credential alone', () => {
		const baseline = {
			PUBLIC_SUPABASE_URL: 'https://p.supabase.co',
			PUBLIC_SUPABASE_ANON_KEY: 'anon',
			SUPABASE_SERVICE_ROLE_KEY: 'service',
			ACCOUNT_SETUP_SESSION_SECRET: 'setup',
			CRON_SECRET: 'cron',
			APP_PUBLIC_ORIGIN: 'https://app.example'
		};
		const errorsFor = (env: Record<string, string | undefined>) =>
			validateEnvironmentConfig({ mode: 'production', env }).errors;
		expect(errorsFor(baseline)).toEqual([]);
		expect(errorsFor({ ...baseline, CRON_SECRET: undefined, CLEANUP_SECRET: 'cleanup' })).toEqual([]);
		for (const name of Object.keys(baseline).filter((key) => key !== 'APP_PUBLIC_ORIGIN')) {
			for (const missing of [undefined, '', '  ']) {
				const errors = errorsFor({ ...baseline, [name]: missing });
				expect(errors, name).toHaveLength(1);
				expect(errors[0]).toContain(name);
			}
		}
	});

	it('a production configuration validates exactly when every required credential is set and its public origins are HTTPS or loopback HTTP', () => {
		const origin = fc.oneof(
			fc.webUrl(),
			fc.constantFrom('http://localhost:5173', 'http://example.com', 'ftp://localhost', 'not a url', '', undefined)
		);
		const credential = fc.oneof(
			{ weight: 6, arbitrary: fc.constant('k') },
			{ weight: 1, arbitrary: fc.constantFrom('', '  ', undefined) }
		);
		const credentials = fc.record({
			PUBLIC_SUPABASE_URL: credential,
			PUBLIC_SUPABASE_ANON_KEY: credential,
			SUPABASE_SERVICE_ROLE_KEY: credential,
			ACCOUNT_SETUP_SESSION_SECRET: credential,
			CRON_SECRET: credential,
			CLEANUP_SECRET: credential
		});
		const allowed = (value: string) => {
			if (!URL.canParse(value)) return false;
			const { protocol, hostname } = new URL(value);
			return protocol === 'https:' || (protocol === 'http:' && LOOPBACK_HOSTS.includes(hostname));
		};
		fc.assert(
			fc.property(origin, origin, credentials, (appOrigin, siteUrl, values) => {
				const env = { ...values, APP_PUBLIC_ORIGIN: appOrigin, PUBLIC_SITE_URL: siteUrl };
				const set = (value: string | undefined): value is string => !!value?.trim();
				const origins = [appOrigin, siteUrl].filter(set);
				const complete =
					[
						values.PUBLIC_SUPABASE_URL,
						values.PUBLIC_SUPABASE_ANON_KEY,
						values.SUPABASE_SERVICE_ROLE_KEY,
						values.ACCOUNT_SETUP_SESSION_SECRET
					].every(set) &&
					(set(values.CRON_SECRET) || set(values.CLEANUP_SECRET));
				const { errors } = validateEnvironmentConfig({ mode: 'production', env });
				expect(errors.length === 0).toBe(complete && origins.length > 0 && origins.every(allowed));
			}),
			{ numRuns: 500 }
		);
	});

	it('PROVEN by argument: fail always throws a RequestFailure that keeps its status and is an Error', () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 100, max: 599 }),
				fc.string(),
				fc.option(fc.string(), { nil: undefined }),
				(status, message, reason) => {
					try {
						fail(status, message, { reason });
					} catch (error) {
						expect(error).toBeInstanceOf(RequestFailure);
						expect(error).toBeInstanceOf(Error);
						expect(error).toMatchObject({ status, message, reason, name: 'RequestFailure' });
						return;
					}
					expect.fail('fail returned');
				}
			)
		);
	});

	it('an upload passes the PDF or photo check exactly when its first bytes carry the declared format’s magic number', async () => {
		const text = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
		const heif = (b: Uint8Array) => text(b, 4, 8) === 'ftyp' && HEIF_BRANDS.includes(text(b, 8, 12));
		const magic: Record<string, (bytes: Uint8Array) => boolean> = {
			'application/pdf': (b) => text(b, 0, 4) === '%PDF',
			'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
			'image/png': (b) => text(b, 0, 8) === '\x89PNG\r\n\x1a\n',
			'image/heic': heif,
			'image/heif': heif
		};
		const ftyp = (brand: string) => [0, 0, 0, 24, ...Buffer.from(`ftyp${brand}`)];
		const prefixes = [
			[0x25, 0x50, 0x44, 0x46],
			[0xff, 0xd8, 0xff],
			[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
			...HEIF_BRANDS.map(ftyp),
			ftyp('mp42'),
			[0x25, 0x50, 0x44, 0],
			[0xff, 0xd8, 0],
			[0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0],
			[0, 0, 0, 24, 0x66, 0x74, 0x79, 0, 0x68, 0x65, 0x69, 0x63],
			[]
		];
		const types = [...Object.keys(magic), 'text/plain', ''];
		const check = async (content: Uint8Array<ArrayBuffer>, type: string) => {
			const file = new File([content], 'upload', { type });
			const expected = !(type in magic) ? 'type' : magic[type](content) ? null : 'contents';
			expect(await pdfOrPhotoFileProblem(file)).toBe(expected);
			const sensitive = type === 'application/pdf' && magic[type](content) ? null : 'Only PDF files are allowed.';
			expect(await validateSensitivePdfFile(file)).toBe(sensitive);
		};
		for (const prefix of prefixes) for (const type of types) await check(new Uint8Array(prefix), type);
		const bytes = fc
			.tuple(fc.constantFrom(...prefixes), fc.uint8Array({ maxLength: 12 }))
			.map(([prefix, rest]) => new Uint8Array([...prefix, ...rest]));
		await fc.assert(fc.asyncProperty(bytes, fc.constantFrom(...types), check));
	});

	it('a sensitive file path is always org/scope/record/name with one plain filename segment', () => {
		fc.assert(
			fc.property(
				fc.uuid(),
				fc.uuid(),
				fc.oneof(fc.string({ unit: 'binary' }), fc.constantFrom('a/b.pdf', '../../x.pdf', 'x\\y.pdf', 'scan (1).pdf')),
				(orgId, recordId, filename) => {
					const segments = buildSensitiveFilePath({ orgId, scope: 'sign-in-rosters', recordId, filename }).split('/');
					expect(segments.slice(0, 3)).toEqual([orgId, 'sign-in-rosters', recordId]);
					expect(segments).toHaveLength(4);
					expect(segments[3]).toMatch(/^[A-Za-z0-9._-]*$/);
				}
			)
		);
	});
});

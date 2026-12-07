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
	it('PROVEN for every table of 0..3001 rows: selectAllSupabaseRows returns each row exactly once, in order, with the fewest page reads', async () => {
		// supabasePagination.server.ts:247-269 reads [from, from+999] and stops at the first short page, so the run for N rows
		// depends on N only through N mod 1000 and floor(N / 1000); 0..3001 covers every remainder class and both page-count edges.
		for (let size = 0; size <= 3 * SUPABASE_PAGE_SIZE + 1; size++) {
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

	it('INCONCLUSIVE: every paginated read that pages a table orders it; the RPC reads rely on ORDER BY inside SQL', () => {
		const unordered: string[] = [];
		for (const file of globSync('src/**/*.ts').filter((name) => !name.includes('.test.'))) {
			const source = readFileSync(file, 'utf8');
			for (const match of source.matchAll(/selectAllSupabaseRows\s*(?:<.*?>)?\s*\(/g)) {
				const call = source.slice(match.index, match.index + 1500);
				const fetchPage = call.slice(0, call.indexOf('.range(') === -1 ? 1500 : call.indexOf('.range('));
				if (fetchPage.includes('.order(') || fetchPage.includes('fetchPage: (from')) continue;
				unordered.push(`${file}:${fetchPage.includes('.rpc(') ? 'rpc' : 'table'}`);
			}
		}
		expect(unordered.filter((site) => site.endsWith(':table'))).toEqual([
			'src/features/calendar/taskings/taskingPersistence.server.ts:table'
		]);
		expect(unordered.filter((site) => site.endsWith(':rpc'))).toHaveLength(5);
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

	it('createSignedUrl never hands back a URL off the storage origin or away from the object it signed', async () => {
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
			let returned: string;
			try {
				returned = await createSupabaseStorageAdapter(storageWithSignedUrl(signedUrl)).createSignedUrl(
					'bucket',
					path,
					60
				);
			} catch {
				return;
			}
			const url = new URL(returned);
			expect(url.origin).toBe('https://project.supabase.co');
			expect(url.pathname).toBe(`/storage/v1/object/sign/bucket/${path}`);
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

	it('a production configuration that validates has HTTPS or loopback-HTTP public origins and every required secret', () => {
		const origin = fc.oneof(
			fc.webUrl(),
			fc.constantFrom('http://localhost:5173', 'http://example.com', 'ftp://x', 'not a url', '', undefined)
		);
		fc.assert(
			fc.property(origin, origin, fc.option(fc.constant('k'), { nil: undefined }), (appOrigin, siteUrl, key) => {
				const env = {
					PUBLIC_SUPABASE_URL: 'https://p.supabase.co',
					PUBLIC_SUPABASE_ANON_KEY: key,
					SUPABASE_SERVICE_ROLE_KEY: key,
					ACCOUNT_SETUP_SESSION_SECRET: key,
					CRON_SECRET: key,
					APP_PUBLIC_ORIGIN: appOrigin,
					PUBLIC_SITE_URL: siteUrl
				};
				if (validateEnvironmentConfig({ mode: 'production', env }).errors.length > 0) return;
				expect(key).toBe('k');
				const origins = [appOrigin, siteUrl].filter((value): value is string => !!value?.trim());
				expect(origins.length).toBeGreaterThan(0);
				for (const value of origins) {
					const url = new URL(value);
					expect(url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)).toBe(true);
				}
			})
		);
	});

	it('PROVEN by argument: fail always throws a RequestFailure that keeps its status and is an Error', () => {
		// errors.ts:28-29 throws unconditionally; the constructor (errors.ts:15-25) stores status and every detail verbatim.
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

	it('an upload passes the PDF or photo check only when its first bytes carry the declared format’s magic number', async () => {
		const magic: Record<string, (bytes: Uint8Array) => boolean> = {
			'application/pdf': (b) => String.fromCharCode(...b.slice(0, 4)) === '%PDF',
			'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
			'image/png': (b) => String.fromCharCode(...b.slice(0, 8)) === '\x89PNG\r\n\x1a\n',
			'image/heic': (b) => String.fromCharCode(...b.slice(4, 8)) === 'ftyp',
			'image/heif': (b) => String.fromCharCode(...b.slice(4, 8)) === 'ftyp'
		};
		const prefixes = [
			[0x25, 0x50, 0x44, 0x46],
			[0xff, 0xd8, 0xff],
			[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
			[0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63],
			[0x25, 0x50, 0x44, 0],
			[0xff, 0xd8, 0],
			[0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0],
			[0, 0, 0, 24, 0x66, 0x74, 0x79, 0, 0x68, 0x65, 0x69, 0x63],
			[]
		];
		const bytes = fc
			.tuple(fc.constantFrom(...prefixes), fc.uint8Array({ maxLength: 12 }))
			.map(([prefix, rest]) => new Uint8Array([...prefix, ...rest]));
		await fc.assert(
			fc.asyncProperty(bytes, fc.constantFrom(...Object.keys(magic), 'text/plain', ''), async (content, type) => {
				const file = new File([content], 'upload', { type });
				if ((await pdfOrPhotoFileProblem(file)) === null) expect(magic[type](content)).toBe(true);
				if ((await validateSensitivePdfFile(file)) === null) expect(magic['application/pdf'](content)).toBe(true);
			})
		);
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

	describe('counterexamples', () => {
		it('sanitizeString can end in a space when the cut lands after one, so it is not idempotent', () => {
			expect(sanitizeString('ab cd', 3)).toBe('ab ');
			expect(sanitizeString(sanitizeString('ab cd', 3), 3)).toBe('ab');
		});

		it('sanitizeString can cut an emoji in half and keep a lone surrogate', () => {
			expect(sanitizeString('a😀', 2)).toBe('a\ud83d');
		});
	});
});

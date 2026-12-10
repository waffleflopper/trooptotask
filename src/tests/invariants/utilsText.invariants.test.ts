import ExcelJS from 'exceljs';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { postImportChunk } from '$lib/utils/importChunkRequest';
import { isUuid } from '$lib/utils/inputSchemas';
import { sanitizeErrorForLog } from '$lib/utils/logSanitize';
import { mergeById } from '$lib/utils/mergeById';
import { staysOnPage } from '$lib/utils/staysOnPage';
import { isPromiseLike, observeDeferred } from '$lib/utils/streamedRouteData';
import {
	addTableSheet,
	contentDispositionAttachment,
	createWorkbook,
	filenameFromContentDisposition,
	workbookBufferResponse,
	writeWorkbookBuffer
} from '$lib/utils/workbook';
import { validateEmail } from '$lib/server/validation';

const latin1Name = fc
	.string({
		unit: fc
			.oneof(fc.integer({ min: 0x20, max: 0x7e }), fc.integer({ min: 0xa0, max: 0xff }))
			.map((code) => String.fromCharCode(code)),
		minLength: 1,
		maxLength: 40
	})
	.filter((name) => name.trim() === name && name.length > 0);
const unicodeName = fc.oneof(
	fc.constantFrom(
		'SGT_O’Brien_Pat-export.xlsx',
		'Nguyễn_Văn.xlsx',
		'李雷 export.xlsx',
		'a😀b.xlsx',
		'say ＂hi＂ ＼ ﹨.xlsx',
		"x\"; filename*=UTF-8''evil"
	),
	fc.string({ unit: 'grapheme', minLength: 1, maxLength: 40 })
);
const emailLike = fc.emailAddress().filter(validateEmail);
const digitRun = fc.stringMatching(/^[0-9]{7,30}$/);
const ssnLike = fc.stringMatching(/^\d{3}[-. ]\d{2}[-. ]\d{4}$/);

const secretShaped = fc.oneof(
	fc.emailAddress().filter((email) => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)),
	fc.stringMatching(/^\d{7,16}$/),
	fc.stringMatching(/^\d{3}-\d{2}-\d{4}$/),
	fc.stringMatching(/^\(\d{3}\) \d{3}-\d{4}$/),
	fc.stringMatching(/^\+1 \(\d{3}\) \d{7}$/)
);
const phoneSpellings = ['', '1', '+1', '1 ', '+1 ', '+1-', '+1.'].flatMap((country) =>
	['(202)', '202'].flatMap((area) =>
		['', ' ', '.', '-'].flatMap((first) =>
			['', ' ', '.', '-'].map((second) => `${country}${area}${first}555${second}0100`)
		)
	)
);
const logText = fc
	.array(fc.oneof(secretShaped, fc.constantFrom(' ', ' failed for ', ': ', '(', ')', 'Key (email)=(', 'row ')), {
		maxLength: 8
	})
	.map((parts) => parts.join(''));
const loggable = fc.oneof(
	logText.map((text) => new Error(text)),
	logText.map((message) => ({ message, details: message, code: '23505' })),
	logText,
	fc.anything()
);

const xmlSafe = (text: string) =>
	[...text].every((char) => {
		const code = char.codePointAt(0)!;
		return (code >= 0x20 || code === 0x09 || code === 0x0a) && code !== 0xfffe && code !== 0xffff;
	});

async function roundTrip(values: (string | number | boolean)[]) {
	const workbook = await createWorkbook();
	addTableSheet(workbook, {
		name: 'Data',
		columns: [{ header: 'Value', key: 'value' }],
		rows: values.map((value) => ({ value }))
	});
	const read = new ExcelJS.Workbook();
	await read.xlsx.load(await writeWorkbookBuffer(workbook));
	return values.map((_, index) => read.getWorksheet('Data')!.getCell(index + 2, 1).value);
}

describe('text and boundary utility invariants', () => {
	it('mergeById keeps one item per id, the last write for each, in first-seen order', () => {
		const item = fc.record({ id: fc.constantFrom('a', 'b', 'c', 'd'), v: fc.nat(9) });
		fc.assert(
			fc.property(fc.array(item), fc.array(item), (existing, incoming) => {
				const all = [...existing, ...incoming];
				const merged = mergeById(existing, incoming);
				expect(merged.map((entry) => entry.id)).toEqual([...new Set(all.map((entry) => entry.id))]);
				for (const entry of merged) expect(entry).toBe(all.findLast((candidate) => candidate.id === entry.id));
			})
		);
	});

	it('sanitizeErrorForLog leaves no simple email or 7-digit run, and stays within 1000 characters', () => {
		fc.assert(
			fc.property(loggable, (err) => {
				const once = sanitizeErrorForLog(err);
				expect(once.length).toBeLessThanOrEqual(1000);
				expect(once).not.toMatch(/\d{7}/);
				expect(once).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
			})
		);
	});

	it('sanitizeErrorForLog masks every address validateEmail accepts whole, including a quote in the local part and a host with no dot', () => {
		fc.assert(
			fc.property(emailLike, (email) => {
				expect(sanitizeErrorForLog(`Invite failed for ${email}`)).toBe('Invite failed for [email]');
			})
		);
		expect(sanitizeErrorForLog("Invite failed for pat.o'brien@army.mil.")).toBe('Invite failed for [email].');
		expect(sanitizeErrorForLog('Invite failed for ops@localhost')).toBe('Invite failed for [email]');
	});

	it('sanitizeErrorForLog leaves no part of two addresses written with nothing between them', () => {
		fc.assert(
			fc.property(emailLike, emailLike, (first, second) => {
				expect(sanitizeErrorForLog(`Invite failed for ${first}${second}`)).toMatch(/^Invite failed for (\[email\])+$/);
			})
		);
		expect(sanitizeErrorForLog('Invite failed for a@b.comx@y.com')).toBe('Invite failed for [email]');
	});

	it('sanitizeErrorForLog masks a run of 7 or more digits as a whole, and an SSN-shaped number whatever its separator', () => {
		fc.assert(
			fc.property(digitRun, ssnLike, (digits, ssn) => {
				expect(sanitizeErrorForLog(`card ${digits}`)).toBe('card [number]');
				expect(sanitizeErrorForLog(`ssn ${ssn}`)).toBe('ssn [number]');
			})
		);
	});

	it('sanitizeErrorForLog masks a phone number whole in all 224 spellings of country code, area code and separators', () => {
		expect(phoneSpellings).toHaveLength(224);
		for (const phone of phoneSpellings) expect(sanitizeErrorForLog(`call ${phone} now`)).toBe('call [number] now');
		expect(sanitizeErrorForLog('+1 (202) 5550100')).toBe('[number]');
		expect(sanitizeErrorForLog({ message: 'Text +1 (202) 5550100 bounced' })).toBe('message=Text [number] bounced');
	});

	it('sanitizeErrorForLog is idempotent, and its first pass leaves no run of 7 digits for a later one', () => {
		const settled = (err: unknown) => {
			const once = sanitizeErrorForLog(err);
			expect(once).not.toMatch(/\d{7}/);
			expect(sanitizeErrorForLog(once)).toBe(once);
		};
		fc.assert(fc.property(loggable, settled));
		for (const text of ['(555) 123-4567123-45-6789', '123-45-6789555-123-4567', '4111111111111111 123.45.6789']) {
			settled(text);
		}
		for (const detail of ['Key (name)=(Test Group) already exists.', 'Failing row contains (1, Test Group).']) {
			settled({ details: detail, hint: 'Rename it (or remove it).' });
		}
	});

	it('sanitizeErrorForLog keeps no Postgres key value, however many ") " it holds, and keeps the sentence after it', () => {
		const value = fc
			.array(fc.constantFrom('SECRET', ') ', ' (', '(', ')', ', ', 'a', ' ', '\n'), { maxLength: 8 })
			.map((parts) => `SECRET${parts.join('')}`);
		fc.assert(
			fc.property(value, (secret) => {
				const detail = `Key (organization_id, name)=(7, ${secret}) already exists.`;
				const error = new Error(detail);
				for (const logged of [
					sanitizeErrorForLog(error),
					sanitizeErrorForLog({ details: detail }),
					sanitizeErrorForLog(detail)
				]) {
					expect(logged).not.toContain('SECRET');
					expect(logged).toContain('Key (organization_id, name)=[?] already exists.');
				}
			})
		);
	});

	it('sanitizeErrorForLog drops the key value and the failing row from a plain string', () => {
		expect(sanitizeErrorForLog('Key (name)=(Test Group) already exists.')).toBe('Key (name)=[?] already exists.');
		expect(sanitizeErrorForLog('Failing row contains (1, Test Group, f).')).toBe('Failing row contains [?]');
	});

	it('isUuid accepts every RFC 4122 id in either case and only the 8-4-4-4-12 hex shape Postgres uuid parses', () => {
		fc.assert(
			fc.property(fc.uuid(), fc.string(), (id, other) => {
				expect(isUuid(id) && isUuid(id.toUpperCase())).toBe(true);
				for (const value of [other, `${id}x`, ` ${id}`, id.replaceAll('-', '')]) {
					if (isUuid(value)) expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
				}
			})
		);
	});

	it('a Latin-1 filename survives contentDispositionAttachment, the HTTP header and filenameFromContentDisposition, with quotes and backslashes made safe', () => {
		fc.assert(
			fc.property(latin1Name, (name) => {
				const header = workbookBufferResponse(new Uint8Array(), name).headers.get('Content-Disposition');
				expect(filenameFromContentDisposition(header, 'fallback.xlsx')).toBe(name.replace(/["\\]/g, '_'));
				expect(contentDispositionAttachment(name)).toMatch(
					/^attachment; filename="[^"\\]*"(; filename\*=UTF-8''[\w%.~!$&+^`|#-]+)?$/
				);
			})
		);
	});

	it('any filename, including characters above U+00FF, makes a valid header whose ASCII fallback and filename* read back as the name', () => {
		fc.assert(
			fc.property(unicodeName, (name) => {
				const header = workbookBufferResponse(new Uint8Array(), name).headers.get('Content-Disposition')!;
				expect(header).toMatch(/^[\x20-\x7e]*$/);
				expect(header).toMatch(/^attachment; filename="[^"\\]*"(; filename\*=UTF-8''[\w%.~!$&+^`|#-]+)?$/);
				const unsafe = (char: string) => char === '"' || char === '\\' || char < ' ' || char === '\u007f';
				expect(filenameFromContentDisposition(header, 'fallback.xlsx')).toBe(
					[...name].map((char) => (unsafe(char) ? '_' : char)).join('')
				);
			})
		);
	});

	it('a filename* that does not decode falls back to the plain filename', () => {
		const header = `attachment; filename="plain.xlsx"; filename*=UTF-8''%E0%A4%A`;
		expect(filenameFromContentDisposition(header, 'fallback.xlsx')).toBe('plain.xlsx');
	});

	it('an ASCII name with a quote, backslash or control character sends it as "_" in filename and no filename*', () => {
		expect(contentDispositionAttachment('a"b\\c\nd.xlsx')).toBe('attachment; filename="a_b_c_d.xlsx"');
	});

	it('a character that folds to a quote or backslash never puts a bare one in the ASCII filename fallback', () => {
		for (const [char, encoded] of [
			['＂', '%EF%BC%82'],
			['＼', '%EF%BC%BC'],
			['﹨', '%EF%B9%A8']
		]) {
			expect(contentDispositionAttachment(`a${char}b.xlsx`)).toBe(
				`attachment; filename="a_b.xlsx"; filename*=UTF-8''a${encoded}b.xlsx`
			);
		}
	});

	it('every exported string, number and boolean reads back from the workbook as written, and an empty string as an empty cell', async () => {
		const cell = fc.oneof(
			fc.string({ unit: 'grapheme', maxLength: 20 }).filter((text) => xmlSafe(text) && !/_x[0-9A-Fa-f]{4}_/.test(text)),
			fc.double({ noNaN: true, noDefaultInfinity: true }).filter((value) => !Object.is(value, -0)),
			fc.boolean()
		);
		await fc.assert(
			fc.asyncProperty(fc.array(cell, { minLength: 1, maxLength: 20 }), async (values) => {
				const read = await roundTrip(values);
				expect(read).toEqual(values.map((value) => (value === '' ? null : value)));
			}),
			{ numRuns: 25 }
		);
	});

	it('postImportChunk reports saved with the parsed data for exactly a 2xx/3xx reply whose body passes the schema, refused with the reply’s message for exactly a 4xx, and unconfirmed otherwise', async () => {
		const schema = z.object({ count: z.number() });
		const messageIn = (received: unknown) => {
			if (typeof received === 'string') return received.trim() || 'Not saved';
			if (!received || typeof received !== 'object') return 'Not saved';
			const { message, error, details } = received as Record<string, unknown>;
			const detail = [message, error, details].find((value) => typeof value === 'string' && value.trim() !== '');
			return detail ?? 'Not saved';
		};
		const check = async (status: number | null, body: unknown) => {
			const sent = status === null || [204, 205, 304].includes(status) ? undefined : JSON.stringify(body);
			const received: unknown = sent === undefined ? undefined : JSON.parse(sent);
			const parsed = schema.safeParse(received);
			const expected =
				status !== null && status >= 400 && status < 500
					? { kind: 'refused', message: messageIn(received) }
					: status !== null && status < 400 && parsed.success
						? { kind: 'saved', data: parsed.data }
						: { kind: 'unconfirmed' };
			vi.stubGlobal('fetch', async () => {
				if (status === null) throw new TypeError('network');
				return new Response(sent ?? null, { status });
			});
			try {
				const reply = await postImportChunk('/import', { rows: [] }, { fallbackMessage: 'Not saved', schema });
				expect(reply, `${status} ${sent}`).toEqual(expected);
			} finally {
				vi.unstubAllGlobals();
			}
		};
		const bodies = [
			{ count: 3 },
			{ message: 'Row 4 is invalid' },
			{ message: ' ', error: 'Duplicate row' },
			{ details: 'Too many rows' },
			'  nope  ',
			{}
		];
		await check(null, bodies[0]);
		for (let status = 200; status <= 599; status++) for (const body of bodies) await check(status, body);
		await fc.assert(
			fc.asyncProperty(fc.option(fc.integer({ min: 200, max: 599 }), { nil: null }), fc.anything(), check)
		);
	});

	it('observeDeferred calls nothing once cancelled and its returned promise never rejects when the callbacks do not throw', async () => {
		await fc.assert(
			fc.asyncProperty(fc.boolean(), fc.boolean(), fc.anything(), async (rejects, cancelled, value) => {
				const calls: string[] = [];
				const source = rejects ? Promise.reject(value) : Promise.resolve(value);
				await observeDeferred(source, {
					fallbackMessage: 'Could not load',
					isCancelled: () => cancelled,
					onResolve: () => calls.push('resolve'),
					onReject: (error) => calls.push(error instanceof Error ? 'reject' : 'not-an-error')
				});
				expect(calls).toEqual(cancelled ? [] : [rejects ? 'reject' : 'resolve']);
			})
		);
		expect([isPromiseLike(Promise.resolve(1)), isPromiseLike({ then: 1 }), isPromiseLike(null)]).toEqual([
			true,
			false,
			false
		]);
	});

	it('observeDeferred calls exactly one callback: a throwing onResolve is not reported as a load failure', async () => {
		const calls: string[] = [];
		const observed = observeDeferred(Promise.resolve(1), {
			fallbackMessage: 'Could not load',
			onResolve: () => {
				calls.push('resolve');
				throw new Error('render bug');
			},
			onReject: (error) => calls.push(`reject: ${error.message}`)
		});
		await expect(observed).rejects.toThrow('render bug');
		expect(calls).toEqual(['resolve']);
	});

	it('PROVEN by exhaustion over the listed ends: staysOnPage is true exactly for a shallow move that keeps the pathname', () => {
		const ends = [
			{ path: '/a', pathname: '/a' },
			{ path: '/a?x=1', pathname: '/a' },
			{ path: '/a#h', pathname: '/a' },
			{ path: '/b', pathname: '/b' }
		].map(({ path, pathname }) => ({ url: new URL(path, 'https://app.test'), pathname }));
		for (const shallow of [true, false, undefined]) {
			for (const from of [...ends, null, undefined]) {
				for (const to of [...ends, null]) {
					const expected = shallow === true && !!from && !!to && from.pathname === to.pathname;
					expect(staysOnPage({ shallow, from, to }), `${shallow} ${from?.url.href} ${to?.url.href}`).toBe(expected);
				}
			}
		}
	});

	describe('counterexamples', () => {
		it('an exported cell holding _x0041_ reads back as "A", because Excel decodes the escape the writer did not encode', async () => {
			expect(await roundTrip(['_x0041_'])).toEqual(['A']);
		});
	});
});

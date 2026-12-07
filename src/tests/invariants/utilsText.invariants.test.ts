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
	.filter((name) => name.trim() === name && name.length > 0 && !name.includes("filename*=UTF-8''"));

const secretShaped = fc.oneof(
	fc.emailAddress().filter((email) => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)),
	fc.stringMatching(/^\d{7,16}$/),
	fc.stringMatching(/^\d{3}-\d{2}-\d{4}$/),
	fc.stringMatching(/^\(\d{3}\) \d{3}-\d{4}$/)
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
				expect(contentDispositionAttachment(name)).toMatch(/^attachment; filename="[^"\\]*"$/);
			})
		);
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
		it('a personnel export filename with a curly apostrophe makes workbookBufferResponse throw', () => {
			expect(() => workbookBufferResponse(new Uint8Array(), 'SGT_O’Brien_Pat-export-2026-01-01.xlsx')).toThrow(
				/greater than 255/
			);
		});

		it('an email validateEmail accepts can leave its local part in the log', () => {
			expect(validateEmail("pat.o'brien@army.mil")).toBe(true);
			expect(sanitizeErrorForLog("Invite failed for pat.o'brien@army.mil")).toBe("Invite failed for pat.o'[email]");
			expect(validateEmail('ops@localhost')).toBe(true);
			expect(sanitizeErrorForLog('Invite failed for ops@localhost')).toBe('Invite failed for ops@localhost');
		});

		it('a phone number that abuts an SSN-shaped value unmasks the SSN, so a second pass masks more', () => {
			const once = sanitizeErrorForLog('(555) 123-4567123-45-6789');
			expect(once).toBe('[number]123-45-6789');
			expect(sanitizeErrorForLog(once)).toBe('[number][number]');
		});

		it('a 16-digit number keeps its last six digits after masking', () => {
			expect(sanitizeErrorForLog('card 4111111111111111')).toBe('card [number]111111');
		});

		it('a dotted SSN-shaped number is not masked', () => {
			expect(sanitizeErrorForLog('ssn 123.45.6789')).toBe('ssn 123.45.6789');
		});

		it('a Postgres key value containing ") " leaks its tail into the log', () => {
			const error = new Error('Key (organization_id, name)=(7, Alpha (1st) Platoon) already exists.');
			expect(sanitizeErrorForLog(error).split(' stack=')[0]).toBe(
				'name=Error message=Key (organization_id, name)=(?) Platoon) already exists.'
			);
		});

		it('an exported cell holding _x0041_ reads back as "A", because Excel decodes the escape the writer did not encode', async () => {
			expect(await roundTrip(['_x0041_'])).toEqual(['A']);
		});

		it('observeDeferred reports a throwing onResolve as a load failure, so both callbacks run', async () => {
			const calls: string[] = [];
			await observeDeferred(Promise.resolve(1), {
				fallbackMessage: 'Could not load',
				onResolve: () => {
					calls.push('resolve');
					throw new Error('render bug');
				},
				onReject: (error) => calls.push(`reject: ${error.message}`)
			});
			expect(calls).toEqual(['resolve', 'reject: render bug']);
		});
	});
});

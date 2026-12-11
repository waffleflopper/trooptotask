import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseCriticalTasksReadModelAdapter } from './criticalTasksReadModel.server';

describe('Critical Tasks latest completion provider', () => {
	it('retains all 1000 latest records across the provider page limit', async () => {
		const rows = Array.from({ length: 1000 }, (_, index) => ({
			id: `completion-${index}`,
			personnel_id: `person-${index}`,
			ict_task_id: 'task-common',
			completed_at: '2026-09-29',
			created_at: '2026-09-29T12:00:00.654321Z',
			validation_method: 'Demonstration',
			validated_by: null,
			notes: `Row${index}`,
			logged_by: null
		}));
		const servedOffsets: number[] = [];
		const client = createClient('https://synthetic.example.test', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async (input, init) => {
					const url = new URL(String(input));
					expect(JSON.parse(String(init?.body))).toEqual({
						p_organization_id: 'org-a',
						p_personnel_ids: null,
						p_ict_task_ids: null
					});
					expect(url.searchParams.get('order')).toBe('personnel_id.asc,ict_task_id.asc');
					const offset = Number(url.searchParams.get('offset') ?? 0);
					if (offset !== 0 && offset !== 1000) throw new Error('Unexpected page after terminal response');
					servedOffsets.push(offset);
					return Response.json(rows.slice(offset, offset + 1000));
				}
			}
		});
		const result = await createSupabaseCriticalTasksReadModelAdapter(client).findLatestCompletions('org-a');
		expect(result.map((row) => row.id)).toEqual(rows.map((row) => row.id));
		expect(result[0]).toEqual({
			id: 'completion-0',
			personnelId: 'person-0',
			ictTaskId: 'task-common',
			completedAt: '2026-09-29',
			createdAt: '2026-09-29T12:00:00.654321Z',
			validationMethod: 'Demonstration',
			validatedBy: null,
			notes: 'Row0',
			loggedBy: null
		});
		expect(servedOffsets).toEqual([0, 1000]);
	});

	it('returns every requested record in person and task order when the request spans many pages', async () => {
		const people = Array.from({ length: 450 }, (_, index) => `person-${String(index).padStart(3, '0')}`);
		const tasks = Array.from({ length: 30 }, (_, index) => `task-${String(index).padStart(2, '0')}`);
		const stored = people.flatMap((personnelId) =>
			tasks.map((ictTaskId) => ({
				id: `${personnelId}:${ictTaskId}`,
				personnel_id: personnelId,
				ict_task_id: ictTaskId
			}))
		);
		const client = createClient('https://synthetic.example.test', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async (input, init) => {
					const url = new URL(String(input));
					const body = JSON.parse(String(init?.body));
					const offset = Number(url.searchParams.get('offset') ?? 0);
					const limit = Number(url.searchParams.get('limit'));
					const selected = stored.filter(
						(row) =>
							(!body.p_personnel_ids || body.p_personnel_ids.includes(row.personnel_id)) &&
							(!body.p_ict_task_ids || body.p_ict_task_ids.includes(row.ict_task_id))
					);
					return Response.json(selected.slice(offset, offset + limit));
				}
			}
		});
		const result = await createSupabaseCriticalTasksReadModelAdapter(client).findLatestCompletions('org-a', {
			personnelIds: [...people].reverse().concat(people[0]),
			taskIds: tasks
		});
		expect(result.map((row) => row.id)).toEqual(stored.map((row) => row.id));
	});

	it.each(['personnelIds', 'taskIds'] as const)(
		'returns no records for empty %s without contacting the provider',
		async (field) => {
			const client = createClient('https://synthetic.example.test', 'synthetic-key', {
				auth: { persistSession: false, autoRefreshToken: false },
				global: {
					fetch: async () => {
						throw new Error('Empty scope must not contact provider');
					}
				}
			});
			await expect(
				createSupabaseCriticalTasksReadModelAdapter(client).findLatestCompletions('org-a', { [field]: [] })
			).resolves.toEqual([]);
		}
	);

	it('rejects unavailable later history rather than returning an incomplete first page', async () => {
		const client = createClient('https://synthetic.example.test', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async (input) => {
					const offset = Number(new URL(String(input)).searchParams.get('offset') ?? 0);
					return offset >= 1000
						? Response.json({ message: 'History unavailable' }, { status: 503 })
						: Response.json(Array.from({ length: 1000 }, (_, index) => ({ id: `completion-${index}` })));
				}
			}
		});
		await expect(createSupabaseCriticalTasksReadModelAdapter(client).findLatestCompletions('org-a')).rejects.toThrow(
			'History unavailable'
		);
	});

	it('rejects a wide roster read when the history of any requested person is unavailable', async () => {
		const people = Array.from({ length: 450 }, (_, index) => `person-${index}`);
		const client = createClient('https://synthetic.example.test', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async (_input, init) =>
					JSON.parse(String(init?.body)).p_personnel_ids.includes('person-449')
						? Response.json({ message: 'History unavailable' }, { status: 503 })
						: Response.json([])
			}
		});
		await expect(
			createSupabaseCriticalTasksReadModelAdapter(client).findLatestCompletions('org-a', {
				personnelIds: people,
				taskIds: Array.from({ length: 30 }, (_, index) => `task-${index}`)
			})
		).rejects.toThrow('History unavailable');
	});
});

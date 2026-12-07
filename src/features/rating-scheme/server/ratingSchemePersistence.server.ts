import type { SupabaseClient } from '$lib/server/database';
import { selectAllSupabaseRows } from '$lib/server/supabasePagination.server';
import type { RatingSchemePersistence } from '../contracts';
import { lifecycleFailure, ratingRuleFailure } from './ratingSchemeLifecycleFailure.server';
import {
	mapRatingSchemeEntry,
	ratingSchemeCreateValues,
	ratingSchemePatchValues,
	RATING_SCHEME_SELECT,
	type RatingSchemeRow
} from './ratingSchemeEntryMapping.server';

export function createSupabaseRatingSchemePersistence(client: SupabaseClient, orgId: string): RatingSchemePersistence {
	return {
		async listWorkspace() {
			const { data, error } = await selectAllSupabaseRows<RatingSchemeRow>(async (from, to) => {
				return client
					.from('rating_scheme_entries')
					.select(RATING_SCHEME_SELECT)
					.eq('organization_id', orgId)
					.order('rating_period_end', { ascending: true })
					.order('id', { ascending: true })
					.range(from, to);
			});
			if (error) throw new Error((error as { message?: string }).message ?? 'Supabase query failed');
			return (data ?? []).map(mapRatingSchemeEntry);
		},
		async findWriteReference(id) {
			const { data, error } = await client
				.from('rating_scheme_entries')
				.select(
					'rated_person_id,rater_person_id,senior_rater_person_id,intermediate_rater_person_id,reviewer_person_id,rating_period_start,rating_period_end'
				)
				.eq('organization_id', orgId)
				.eq('id', id)
				.single();
			if (error) {
				if (error.code === 'PGRST116') return null;
				throw new Error(error.message);
			}
			return data
				? {
						ratedPersonId: data.rated_person_id,
						raterPersonId: data.rater_person_id,
						seniorRaterPersonId: data.senior_rater_person_id,
						intermediateRaterPersonId: data.intermediate_rater_person_id,
						reviewerPersonId: data.reviewer_person_id,
						ratingPeriodStart: data.rating_period_start,
						ratingPeriodEnd: data.rating_period_end
					}
				: null;
		},
		async listPersonReadiness(personnelId) {
			const { data, error } = await selectAllSupabaseRows<RatingSchemeRow>(async (from, to) => {
				return client
					.from('rating_scheme_entries')
					.select(RATING_SCHEME_SELECT)
					.eq('organization_id', orgId)
					.eq('rated_person_id', personnelId)
					.order('rating_period_end', { ascending: false })
					.order('id', { ascending: false })
					.range(from, to);
			});
			if (error) throw new Error((error as { message?: string }).message ?? 'Supabase query failed');
			return (data ?? []).map(mapRatingSchemeEntry);
		},
		async countEntries() {
			const { count, error } = await client
				.from('rating_scheme_entries')
				.select('id', { count: 'exact', head: true })
				.eq('organization_id', orgId);
			if (error) throw new Error(error.message);
			return count ?? 0;
		},
		async create(input) {
			const { data, error } = await client
				.from('rating_scheme_entries')
				.insert({ ...ratingSchemeCreateValues(input), organization_id: orgId })
				.select(RATING_SCHEME_SELECT)
				.single();
			if (error) {
				ratingRuleFailure(error);
				throw new Error(error.message);
			}
			return mapRatingSchemeEntry(data as RatingSchemeRow);
		},
		async update(id, patch) {
			const { data, error } = await client
				.from('rating_scheme_entries')
				.update(ratingSchemePatchValues(patch))
				.eq('organization_id', orgId)
				.eq('id', id)
				.select(RATING_SCHEME_SELECT)
				.maybeSingle();
			if (error) {
				ratingRuleFailure(error);
				throw new Error(error.message);
			}
			return data ? mapRatingSchemeEntry(data as RatingSchemeRow) : null;
		},
		async delete(id) {
			const { error } = await client.from('rating_scheme_entries').delete().eq('organization_id', orgId).eq('id', id);
			if (error) throw new Error(error.message);
		},
		async transition(id, { from, to }) {
			const { data, error } = await client.rpc('transition_rating_scheme_entry', {
				p_organization_id: orgId,
				p_entry_id: id,
				p_from: from ?? undefined,
				p_to: to ?? undefined
			});
			if (error) return lifecycleFailure(error);
			const result = data as { moved: boolean; entry: RatingSchemeRow };
			return { entry: mapRatingSchemeEntry(result.entry), moved: result.moved };
		},
		async setArchived(id, archived) {
			const { data, error } = await client.rpc('set_rating_scheme_entry_archived', {
				p_organization_id: orgId,
				p_entry_id: id,
				p_archived: archived
			});
			if (error) return lifecycleFailure(error);
			const result = data as { changed: boolean; entry: RatingSchemeRow };
			return { entry: mapRatingSchemeEntry(result.entry), changed: result.changed };
		},
		async changeRater(id, change) {
			const { data, error } = await client.rpc('change_rating_scheme_rater', {
				p_organization_id: orgId,
				p_entry_id: id,
				p_change_date: change.changeDate,
				p_rater_person_id: change.raterPersonId ?? undefined,
				p_rater_name: change.raterName ?? undefined
			});
			if (error) return lifecycleFailure(error);
			const result = data as { entry: RatingSchemeRow; successor: RatingSchemeRow | null };
			return {
				entry: mapRatingSchemeEntry(result.entry),
				successor: result.successor && mapRatingSchemeEntry(result.successor)
			};
		}
	};
}

import {
	classifyWrite,
	rejectedRequestMessage,
	stillInOrganizationLifetime,
	settleOnlyWithinOrganizationLifetime
} from '$lib/stores/core';
import { type PersonnelFieldBulkResult, type PersonnelFieldChange } from './contracts';
import type { Personnel } from './personnel.types';
import { withFieldChange } from './personnelFieldChange';
import type { RosterPeek } from './rosterPeek.svelte';
import { personnelStore } from './stores/personnel.svelte';
import { PEOPLE_PER_REQUEST } from './utils/requestInBatches';
import { PERSONNEL_FIELD_UNCONFIRMED_MESSAGE, setPersonnelField } from './utils/setPersonnelField';

export interface RosterFieldSaveDeps {
	orgId: string;
	isCurrent: () => boolean;
	peek: Pick<RosterPeek, 'changed'>;
	refreshSignals: (ids: string[]) => void;
	save?: typeof setPersonnelField;
}

export interface RosterFieldInterruption {
	outcome: 'not-saved' | 'unconfirmed';
	failedIds: string[];
	unsentIds: string[];
	message: string;
}

export interface RosterFieldSaveResult {
	answered: PersonnelFieldBulkResult;
	interrupted: RosterFieldInterruption | null;
}

export async function saveRosterField(
	targets: readonly Personnel[],
	change: PersonnelFieldChange,
	ids: string[],
	{ orgId, isCurrent, peek, refreshSignals, save = setPersonnelField }: RosterFieldSaveDeps
): Promise<RosterFieldSaveResult> {
	const inLifetime = stillInOrganizationLifetime();
	const answered: PersonnelFieldBulkResult = {
		field: change.field,
		value: change.value,
		updatedIds: [],
		refusedIds: [],
		unavailableIds: []
	};
	for (let start = 0; start < ids.length; start += PEOPLE_PER_REQUEST) {
		const batch = ids.slice(start, start + PEOPLE_PER_REQUEST);
		let result: PersonnelFieldBulkResult;
		try {
			result = await settleOnlyWithinOrganizationLifetime(
				save(orgId, batch, change),
				() => inLifetime() && isCurrent()
			);
		} catch (error) {
			const outcome = classifyWrite(error) === 'not-saved' ? 'not-saved' : 'unconfirmed';
			const fallback = outcome === 'not-saved' ? 'The change was not saved.' : PERSONNEL_FIELD_UNCONFIRMED_MESSAGE;
			return {
				answered,
				interrupted: {
					outcome,
					failedIds: batch,
					unsentIds: ids.slice(start + batch.length),
					message: rejectedRequestMessage(error, fallback)
				}
			};
		}
		const updated = new Set(result.updatedIds);
		const saved = { field: result.field, value: result.value };
		for (const person of targets) {
			if (updated.has(person.id)) peek.changed(person.id, person, withFieldChange(person, saved));
		}
		if (updated.size) refreshSignals([...updated]);
		personnelStore.updateLocalWhere(
			(person) => updated.has(person.id),
			(person) => withFieldChange(person, saved)
		);
		answered.value = result.value;
		answered.updatedIds.push(...result.updatedIds);
		answered.refusedIds.push(...result.refusedIds);
		answered.unavailableIds.push(...result.unavailableIds);
	}
	return { answered, interrupted: null };
}

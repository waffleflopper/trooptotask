import { createContext } from 'svelte';
import type { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { PersonnelWorkspaceResult } from './contracts';

export const [getPersonnelWorkspace, setPersonnelWorkspace] = createContext<LaneWorkspace<PersonnelWorkspaceResult>>();

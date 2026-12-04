import { createContext } from 'svelte';

export interface AppDialogState {
	readonly busy: boolean;
	readonly closeBlocked: boolean;
	readonly tone: AppDialogTone;
	readonly voice: AppDialogVoice;
}

export type AppDialogTone = 'default' | 'destructive';

export type AppDialogVoice = 'default' | 'editorial' | 'form' | 'announcement';

export const [getAppDialogState, setAppDialogState] = createContext<AppDialogState>();

import { getBrowserLocalStorage } from '$lib/web/browserStorage';
import { ICT_VALIDATION_METHODS, type IctValidationMethod } from '../criticalTasks.types';

const STORAGE_KEY = 't2t:critical-tasks:last-validation-method';

export function lastValidationMethod(): IctValidationMethod | '' {
	try {
		const stored = getBrowserLocalStorage()?.getItem(STORAGE_KEY);
		return ICT_VALIDATION_METHODS.find((method) => method === stored) ?? '';
	} catch {
		return '';
	}
}

export function rememberValidationMethod(method: IctValidationMethod): void {
	try {
		getBrowserLocalStorage()?.setItem(STORAGE_KEY, method);
	} catch {
		return;
	}
}

import { page } from '$app/state';

export function historyBack(entries = 1) {
	const steps = entries + (page.state.help?.depth ?? 0);
	if (steps === 1) history.back();
	else history.go(-steps);
}

let lifetime = $state(0);
const writeConfirmedListeners = new Set<() => void>();

export function endOrganizationLifetime(): void {
	lifetime++;
}

export function organizationLifetime(): number {
	return lifetime;
}

export function stillInOrganizationLifetime(): () => boolean {
	const started = lifetime;
	return () => started === lifetime;
}

export function settleOnlyWithinOrganizationLifetime<R>(
	work: Promise<R>,
	isCurrent: () => boolean = () => true
): Promise<R> {
	const sameLifetime = stillInOrganizationLifetime();
	const current = () => sameLifetime() && isCurrent();
	return new Promise((resolve, reject) => {
		work.then(
			(value) => current() && resolve(value),
			(error) => current() && reject(error)
		);
	});
}

export function withinOrganizationWrite<R>(
	work: Promise<R>,
	{
		isCurrent = () => true,
		confirmed = () => true
	}: { isCurrent?: () => boolean; confirmed?: (value: R) => boolean } = {}
): Promise<R> {
	const sameLifetime = stillInOrganizationLifetime();
	work.then(
		(value) => {
			if (!sameLifetime() && confirmed(value)) for (const listener of writeConfirmedListeners) listener();
		},
		() => {}
	);
	return settleOnlyWithinOrganizationLifetime(work, isCurrent);
}

export function onWriteConfirmedAfterLifetime(listener: () => void): () => void {
	writeConfirmedListeners.add(listener);
	return () => writeConfirmedListeners.delete(listener);
}

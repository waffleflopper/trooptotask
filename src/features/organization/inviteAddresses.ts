export const MAX_INVITES_PER_SUBMISSION = 50;

export type InviteAddressResult =
	| { email: string; status: 'invited'; message: string }
	| { email: string; status: 'already-invited'; message: string }
	| { email: string; status: 'failed'; message: string };

export function parseInviteAddresses(text: string): string[] {
	const addresses = text
		.replace(/"[^"]*"/g, ' ')
		.split(/[,;\n]/)
		.flatMap((entry) => {
			const pieces = entry.split(/(<[^<>]*>)/);
			return pieces.flatMap((piece, index) => {
				if (index % 2 === 1) return [piece.slice(1, -1)];
				const words = piece.split(/[\s<>]+/);
				return index < pieces.length - 1 ? words.filter((word) => word.includes('@')) : words;
			});
		});
	return [...new Set(addresses.flatMap((part) => (part.trim() ? [part.trim().toLowerCase()] : [])))];
}

export function addressesToRetry(results: readonly InviteAddressResult[]): string[] {
	return results.flatMap((result) => (result.status === 'failed' ? [result.email] : []));
}

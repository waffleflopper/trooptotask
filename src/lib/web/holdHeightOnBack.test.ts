import type { OnNavigate } from '$app/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdHeightOnBack } from './holdHeightOnBack';

let navigate: (navigation: OnNavigate) => void;
vi.mock('$app/navigation', () => ({
	onNavigate: (callback: typeof navigate) => (navigate = callback)
}));

function page(phone: boolean) {
	const body = { scrollHeight: 0, style: { minHeight: '' } };
	vi.stubGlobal('document', { body });
	holdHeightOnBack({ current: phone });
	return (type: 'link' | 'popstate', from: string, to: string, height: number) => {
		body.scrollHeight = height;
		const target = (path: string) => ({ url: new URL(path, 'https://example.test') });
		navigate({ type, from: target(from), to: target(to) } as OnNavigate);
		return body.style.minHeight;
	};
}

afterEach(() => vi.unstubAllGlobals());

describe('holdHeightOnBack', () => {
	it('holds the height a phone page had when Back returns to it, then releases it', () => {
		const go = page(true);

		expect(go('link', '/history', '/record', 3000)).toBe('');
		expect(go('popstate', '/record', '/history', 900)).toBe('3000px');
		expect(go('link', '/history', '/settings', 3000)).toBe('');
	});

	it('leaves the fixed shell alone on a tablet or desktop', () => {
		const go = page(false);

		go('link', '/history', '/record', 800);

		expect(go('popstate', '/record', '/history', 800)).toBe('');
	});
});

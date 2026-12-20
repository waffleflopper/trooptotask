import type { OnNavigate } from '$app/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdHeightOnBack } from './holdHeightOnBack';

let navigate: (navigation: OnNavigate) => void;
vi.mock('$app/navigation', () => ({
	onNavigate: (callback: typeof navigate) => (navigate = callback)
}));

function page() {
	const style = new Map<string, string>();
	const body = {
		scrollHeight: 0,
		style: {
			setProperty: (name: string, value: string) => style.set(name, value),
			removeProperty: (name: string) => style.delete(name)
		}
	};
	vi.stubGlobal('document', { body });
	holdHeightOnBack();
	return (type: 'link' | 'popstate', from: string, to: string, height: number) => {
		body.scrollHeight = height;
		const target = (path: string) => ({ url: new URL(path, 'https://example.test') });
		navigate({ type, from: target(from), to: target(to) } as OnNavigate);
		return style.get('--held-height');
	};
}

afterEach(() => vi.unstubAllGlobals());

describe('holdHeightOnBack', () => {
	it('holds the height a page had when Back returns to it, then releases it', () => {
		const go = page();

		expect(go('link', '/history', '/record', 3000)).toBeUndefined();
		expect(go('popstate', '/record', '/history', 900)).toBe('3000px');
		expect(go('link', '/history', '/settings', 3000)).toBeUndefined();
	});
});

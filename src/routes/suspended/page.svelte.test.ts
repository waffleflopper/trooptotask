// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import Page from './+page.svelte';

afterEach(() => {
	cleanup();
});

it('lets a suspended user submit sign-out to the existing POST action', async () => {
	const { container } = render(Page);
	const submissions: { method: string; pathname: string }[] = [];
	container.addEventListener('submit', (event) => {
		event.preventDefault();
		const form = event.target as HTMLFormElement;
		submissions.push({ method: form.method.toLowerCase(), pathname: new URL(form.action).pathname });
	});

	await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

	expect(submissions).toEqual([{ method: 'post', pathname: '/auth/logout' }]);
});

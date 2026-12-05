import { describe, expect, it } from 'vitest';
import { parseInviteAddresses } from './inviteAddresses';

describe('parseInviteAddresses', () => {
	it('takes the addresses out of a recipient list copied from a mail client', () => {
		expect(
			parseInviteAddresses(
				'Jane Doe <jane@example.com>; "Smith, John" <john@example.com>, <kim@example.com>\nlee@example.com Lee Park <park@example.com>\nAmy <amy@example.com> zed@example.com\nJo <jo@example.com> not-an-email'
			)
		).toEqual([
			'jane@example.com',
			'john@example.com',
			'kim@example.com',
			'lee@example.com',
			'park@example.com',
			'amy@example.com',
			'zed@example.com',
			'jo@example.com',
			'not-an-email'
		]);
	});
});

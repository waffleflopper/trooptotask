import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redactLinkTokens } from './outbound-controls.mjs';

test('redactLinkTokens hides every secret-bearing parameter and leaves other values readable', () => {
	assert.equal(
		redactLinkTokens('/auth/confirm?type=invite&token_hash=abc&next=%2Fauth%2Faccept-invite#access_token=def'),
		'/auth/confirm?type=invite&token_hash=[redacted]&next=%2Fauth%2Faccept-invite#access_token=[redacted]'
	);
	assert.equal(
		redactLinkTokens('/auth/renew-invite?email=a%40example.test'),
		'/auth/renew-invite?email=a%40example.test'
	);
});

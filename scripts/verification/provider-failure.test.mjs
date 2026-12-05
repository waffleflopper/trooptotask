import assert from 'node:assert/strict';
import { test } from 'node:test';
import { providerFailure } from './core.mjs';

const secret = 'service-role-secret-1234';

test('a provider failure never repeats raw subprocess output, which can carry credentials', () => {
	for (const failed of [
		{ stdout: `SUPABASE_SERVICE_ROLE_KEY=${secret}\nTraceback (most recent call last):`, stderr: secret },
		{ stdout: JSON.stringify({ error: secret }), stderr: '' },
		{ stdout: JSON.stringify({ message: { key: secret } }), stderr: '' },
		{ stdout: undefined, stderr: secret, message: `Command failed: python3 ${secret}` }
	]) {
		const failure = providerFailure('create', failed);
		assert.ok(!JSON.stringify({ message: failure.message, code: failure.code }).includes(secret), failure.message);
	}
});

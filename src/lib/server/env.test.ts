import { describe, expect, it } from 'vitest';
import { validateEnvironmentConfig } from './env';

const baseEnv = {
	PUBLIC_SUPABASE_URL: 'https://supabase.example',
	PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
	SUPABASE_SERVICE_ROLE_KEY: 'service-role-key'
};

describe('environment validation', () => {
	it('fails production startup when Account Setup session signing is not configured', () => {
		const result = validateEnvironmentConfig({
			mode: 'production',
			env: {
				...baseEnv,
				APP_PUBLIC_ORIGIN: 'https://app.trooptotask.org'
			}
		});

		expect(result.errors).toContain('ACCOUNT_SETUP_SESSION_SECRET is required in production');
		expect(result.errors.join(' ')).not.toContain('service-role-key');
	});

	it('fails production startup when no maintenance schedule secret is configured', () => {
		const result = validateEnvironmentConfig({
			mode: 'production',
			env: {
				...baseEnv,
				ACCOUNT_SETUP_SESSION_SECRET: 'setup-session-secret',
				APP_PUBLIC_ORIGIN: 'https://app.trooptotask.org'
			}
		});

		expect(result.errors).toEqual(['CRON_SECRET or CLEANUP_SECRET is required in production']);
	});

	it('requires an official public origin in production for auth email URL generation', () => {
		const result = validateEnvironmentConfig({
			mode: 'production',
			env: {
				...baseEnv,
				ACCOUNT_SETUP_SESSION_SECRET: 'setup-session-secret'
			}
		});

		expect(result.errors).toContain(
			'APP_PUBLIC_ORIGIN, PUBLIC_APP_ORIGIN, or PUBLIC_SITE_URL is required in production'
		);
	});

	it('rejects non-HTTPS official public origins outside local development', () => {
		const result = validateEnvironmentConfig({
			mode: 'production',
			env: {
				...baseEnv,
				ACCOUNT_SETUP_SESSION_SECRET: 'setup-session-secret',
				APP_PUBLIC_ORIGIN: 'http://example.com'
			}
		});

		expect(result.errors).toContain('APP_PUBLIC_ORIGIN must use HTTPS outside local development');
	});

	it('starts production with only retained service configuration and no optional-service warnings', () => {
		const result = validateEnvironmentConfig({
			mode: 'production',
			env: {
				...baseEnv,
				ACCOUNT_SETUP_SESSION_SECRET: 'setup-session-secret',
				CRON_SECRET: 'cron-secret',
				APP_PUBLIC_ORIGIN: 'https://app.trooptotask.org',
				RESEND_API_KEY: 'synthetic-email-key',
				RESEND_FROM_EMAIL: 'noreply@example.test',
				RESEND_WEBHOOK_SECRET: 'whsec_synthetic'
			}
		});

		expect(result).toEqual({ errors: [], warnings: [] });
	});
});

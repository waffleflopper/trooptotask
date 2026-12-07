export const PASSWORD_MIN_LENGTH = 12;
/** Supabase Auth hashes passwords with bcrypt, which reads at most 72 bytes of the UTF-8 encoding. */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH_MESSAGE = `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
export const PASSWORD_MAX_LENGTH_MESSAGE = `Password must be ${PASSWORD_MAX_BYTES} characters or fewer`;
export const PASSWORD_MAX_BYTES_MESSAGE = `Password is too long. Use at most ${PASSWORD_MAX_BYTES} bytes: accented letters, non-Latin characters and emoji count as 2 to 4 each.`;
export const PASSWORD_HINT = `Use at least ${PASSWORD_MIN_LENGTH} characters with uppercase, lowercase, and a number. The limit is ${PASSWORD_MAX_BYTES} bytes, and accented letters and emoji count as 2 to 4 each.`;
export const PASSWORD_MISMATCH_MESSAGE = 'Passwords do not match';
export const PASSWORD_REQUIREMENTS_MESSAGE = 'Password must include uppercase, lowercase, and a number';
export const PASSWORD_PROVIDER_REJECTION_MESSAGE = `That password was rejected by account security rules. Choose a different, unique password with at least ${PASSWORD_MIN_LENGTH} characters, including uppercase, lowercase, and a number.`;

const utf8Length = (value: string) => new TextEncoder().encode(value).length;

/** What "too long" means to this person: plain characters for an ASCII password, bytes once accents or emoji are in it. */
export function passwordMaxLabel(password: string): string {
	return utf8Length(password) === password.length
		? `${PASSWORD_MAX_BYTES} characters or fewer`
		: `${PASSWORD_MAX_BYTES} bytes or fewer (accents and emoji count as 2 to 4)`;
}

export function passwordRequirements(password: string) {
	const minLength = password.length >= PASSWORD_MIN_LENGTH;
	const maxLength = utf8Length(password) <= PASSWORD_MAX_BYTES;
	const lowercase = /[a-z]/.test(password);
	const uppercase = /[A-Z]/.test(password);
	const digit = /[0-9]/.test(password);
	return {
		minLength,
		maxLength,
		lowercase,
		uppercase,
		digit,
		valid: minLength && maxLength && lowercase && uppercase && digit
	};
}

export type PasswordChecklistItem = { key: 'length' | 'case' | 'digit' | 'match'; label: string; met: boolean };

export function passwordChecklist(password: string, confirmation: string): PasswordChecklistItem[] {
	const requirements = passwordRequirements(password);
	return [
		{
			key: 'length',
			label: requirements.maxLength ? `${PASSWORD_MIN_LENGTH}+ characters` : passwordMaxLabel(password),
			met: requirements.minLength && requirements.maxLength
		},
		{ key: 'case', label: 'Upper and lower', met: requirements.uppercase && requirements.lowercase },
		{ key: 'digit', label: 'A number', met: requirements.digit },
		{ key: 'match', label: 'Both match', met: password.length > 0 && password === confirmation }
	];
}

export function validatePassword(password: string): string | null {
	const requirements = passwordRequirements(password);
	if (!requirements.minLength) return PASSWORD_MIN_LENGTH_MESSAGE;
	if (!requirements.maxLength)
		return utf8Length(password) === password.length ? PASSWORD_MAX_LENGTH_MESSAGE : PASSWORD_MAX_BYTES_MESSAGE;
	if (!requirements.lowercase || !requirements.uppercase || !requirements.digit) {
		return PASSWORD_REQUIREMENTS_MESSAGE;
	}
	return null;
}

export function mapProviderPasswordError(error: unknown): string | null {
	const message =
		typeof error === 'object' && error && 'message' in error && typeof error.message === 'string'
			? error.message
			: typeof error === 'string'
				? error
				: '';
	const code =
		typeof error === 'object' && error && 'code' in error && typeof error.code === 'string' ? error.code : '';
	const name =
		typeof error === 'object' && error && 'name' in error && typeof error.name === 'string' ? error.name : '';
	const normalized = message.toLowerCase();
	if (code === 'weak_password' || name === 'AuthWeakPasswordError') {
		return PASSWORD_PROVIDER_REJECTION_MESSAGE;
	}
	if (
		normalized.includes('password') &&
		(normalized.includes('weak') ||
			normalized.includes('minimum') ||
			normalized.includes('at least') ||
			normalized.includes('requirement') ||
			normalized.includes('short'))
	) {
		return PASSWORD_PROVIDER_REJECTION_MESSAGE;
	}
	return null;
}

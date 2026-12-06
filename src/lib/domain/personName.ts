interface NamedPerson {
	rank: string;
	lastName: string;
	firstName: string;
}

export function personFullName(person: NamedPerson): string {
	return `${person.rank} ${person.lastName}, ${person.firstName}`;
}

export function personShortName(person: Pick<NamedPerson, 'rank' | 'lastName'>): string {
	return `${person.rank} ${person.lastName}`;
}

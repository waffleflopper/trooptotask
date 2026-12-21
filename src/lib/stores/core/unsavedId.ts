const UNSAVED_ID_PREFIX = 'temp-';

/** The placeholder id an optimistic add carries until the server answers with the real one. */
export const newUnsavedId = (): string => `${UNSAVED_ID_PREFIX}${crypto.randomUUID()}`;

/** True for an id no server has seen yet, so nothing can be asked about it. */
export const isUnsavedId = (id: string): boolean => id.startsWith(UNSAVED_ID_PREFIX);

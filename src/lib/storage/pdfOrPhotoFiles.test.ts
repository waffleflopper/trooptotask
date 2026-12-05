import { describe, expect, it } from 'vitest';
import { declaredPdfOrPhotoType, pdfOrPhotoFileProblem } from './pdfOrPhotoFiles';

describe('declared PDF or photo type', () => {
	it('reads an untyped HEIC by its extension and refuses an untyped text file', () => {
		expect(declaredPdfOrPhotoType({ name: 'IMG_1.HEIC', type: '' })).toBe('image/heic');
		expect(declaredPdfOrPhotoType({ name: 'notes.txt', type: '' })).toBeNull();
	});

	it('trusts the browser type over the extension', () => {
		expect(declaredPdfOrPhotoType({ name: 'scan.pdf', type: 'image/png' })).toBe('image/png');
		expect(declaredPdfOrPhotoType({ name: 'scan.png', type: 'text/plain' })).toBeNull();
	});
});

describe('PDF or photo contents', () => {
	const heic = (box: string) =>
		new File([new Uint8Array([0, 0, 0, 24]), `${box}heic`, 'rest'], 'IMG_1.heic', { type: 'image/heic' });

	it('refuses a HEIC brand without the file type box', async () => {
		expect(await pdfOrPhotoFileProblem(heic('abcd'))).toBe('contents');
	});
});

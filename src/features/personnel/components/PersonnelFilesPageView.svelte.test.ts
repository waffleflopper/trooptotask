// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	PersonnelCounselingRecord,
	PersonnelCounselingsRead,
	PersonnelDocument,
	PersonnelDocumentsRead
} from '../contracts';
import PersonnelFileUploadDialog from './PersonnelFileUploadDialog.svelte';
import PersonnelFilesPageView from './PersonnelFilesPageView.svelte';
import { pressBackdrop, pressEscape } from '$lib/test-support/dialogDismissal';

const navigation = vi.hoisted(() => ({
	afterNavigate: [] as Array<(navigation: { to: { url: URL } | null }) => void>,
	invalidate: vi.fn(async (..._keys: unknown[]) => {}),
	goto: vi.fn(async (href: string, options: { state: object }) => {
		address.shallow = { url: new URL(href, address.url) };
		address.state = options.state;
	})
}));
const address = vi.hoisted(() => ({
	url: new URL('http://localhost/org/org-1/personnel/rivera/files'),
	shallow: null as { url: URL } | null,
	state: {} as object
}));

vi.mock('$app/state', () => ({ page: address }));
vi.mock('$app/navigation', () => ({
	afterNavigate: (callback: (typeof navigation.afterNavigate)[number]) => navigation.afterNavigate.push(callback),
	invalidate: navigation.invalidate,
	goto: navigation.goto
}));

const asOf = '2026-10-19';
const MB = 1024 * 1024;
const FILES_KEY = 'app:personnel-detail-files';
const COUNTS_KEY = 'app:personnel-detail-counts';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	navigation.afterNavigate.length = 0;
	navigation.invalidate.mockClear();
	navigation.goto.mockClear();
	address.url = new URL('http://localhost/org/org-1/personnel/rivera/files');
	address.shallow = null;
	address.state = {};
});

function makeCounseling(id: string, dateConducted: string, overrides: Partial<PersonnelCounselingRecord> = {}) {
	return {
		id,
		personnelId: 'person-1',
		dateConducted,
		title: `Counseling ${id}`,
		status: 'uploaded',
		conductedBy: null,
		uploadedBy: 'SSG Miller',
		fileName: `${id}.pdf`,
		createdAt: `${dateConducted}T15:00:00.000Z`,
		archivedAt: null,
		...overrides
	} satisfies PersonnelCounselingRecord;
}

function makeDocument(id: string, overrides: Partial<PersonnelDocument> = {}) {
	return {
		id,
		personnelId: 'person-1',
		title: `Document ${id}`,
		fileName: `${id}.pdf`,
		fileSizeBytes: 1.2 * MB,
		contentType: 'application/pdf',
		uploadedBy: 'Alvarez',
		createdAt: '2026-04-02T15:00:00.000Z',
		archivedAt: null,
		...overrides
	} satisfies PersonnelDocument;
}

function counselingsRead(overrides: Partial<PersonnelCounselingsRead> = {}): PersonnelCounselingsRead {
	return {
		records: [
			makeCounseling('c1', '2026-10-02'),
			makeCounseling('c2', '2026-08-14'),
			makeCounseling('c3', '2026-06-01')
		],
		total: 5,
		uploaderLabel: 'SSG Miller',
		coveredMonths: ['2026-10', '2026-08', '2026-06', '2025-12'],
		lastConductedOn: '2026-10-02',
		...overrides
	};
}

function documentsRead(overrides: Partial<PersonnelDocumentsRead> = {}): PersonnelDocumentsRead {
	return {
		records: [makeDocument('d1'), makeDocument('d2')],
		total: 4,
		usedBytes: 3 * MB,
		capBytes: 25 * MB,
		...overrides
	};
}

function files(
	counselings: Promise<PersonnelCounselingsRead> = Promise.resolve(counselingsRead()),
	documents: Promise<PersonnelDocumentsRead> = Promise.resolve(documentsRead())
) {
	return { counselings, documents };
}

function mount(props: Partial<{ files: ReturnType<typeof files>; canManage: boolean; personnelId: string }> = {}) {
	const view = render(PersonnelFilesPageView, {
		props: { orgId: 'org-1', personnelId: 'person-1', asOf, files: files(), canManage: true, ...props }
	});
	return view;
}

function json(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function offer(file: File) {
	const input = dropzoneInput();
	await fireEvent.change(input, { target: { files: [file] } });
}

function dropzoneInput() {
	return screen.getByLabelText(/Drop files to upload/) as HTMLInputElement;
}

const pdf = () => new File(['%PDF-1.7'], 'da4856-oct.pdf', { type: 'application/pdf' });
const png = () => new File(['png'], 'range-card.png', { type: 'image/png' });

describe('Add a file dialog, leaving it', () => {
	const openDialog = (file: File | null) => {
		const onClose = vi.fn();
		render(PersonnelFileUploadDialog, {
			props: {
				orgId: 'org-1',
				personnelId: 'person-1',
				uploaderLabel: 'SSG Miller',
				initial: { kind: 'counseling', file },
				onClose,
				onUploaded: vi.fn()
			}
		});
		return onClose;
	};

	it('closes on Escape with no file and nothing typed', async () => {
		const onClose = openDialog(null);

		await pressEscape();

		expect(onClose).toHaveBeenCalledOnce();
	});

	it.each([
		['the file it was handed', pdf(), async () => {}],
		[
			'a typed title',
			null,
			() => fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'October counseling' } })
		]
	])('keeps %s through Escape and a backdrop press', async (_name, file, change) => {
		const onClose = openDialog(file);
		await change();

		await pressEscape();
		await pressBackdrop();

		expect(onClose).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledOnce();
	});
});

describe('Files tab', () => {
	it('does not open a document after the Person was switched away', async () => {
		const open = vi.spyOn(window, 'open').mockImplementation(() => null);
		const pending = deferred<Response>();
		fetchMock.mockReturnValueOnce(pending.promise);
		const view = mount();
		await fireEvent.click(await screen.findByRole('button', { name: 'Open Document d1' }));

		await view.rerender({ personnelId: 'person-2', files: files() });
		await act(async () => pending.resolve(json({ url: 'https://files.invalid/d1.pdf' })));

		expect(open).not.toHaveBeenCalled();
	});

	it('drops a page that arrives after the Person changed', async () => {
		const pending = deferred<Response>();
		fetchMock.mockReturnValueOnce(pending.promise);
		const view = mount();
		await fireEvent.click(await screen.findByRole('button', { name: 'Show 2 older counselings' }));

		await view.rerender({
			personnelId: 'person-2',
			files: files(
				Promise.resolve(counselingsRead({ records: [makeCounseling('n1', '2026-10-05')], total: 1 })),
				Promise.resolve(documentsRead())
			)
		});
		await act(async () =>
			pending.resolve(json([makeCounseling('c4', '2025-12-20', { title: 'December counseling' })]))
		);

		expect(await screen.findByText('Counseling n1')).toBeTruthy();
		expect(screen.queryByText('December counseling')).toBeNull();
	});

	it('archives a counseling and refreshes only the Files reads and the tab counts', async () => {
		fetchMock.mockResolvedValueOnce(json({}));
		mount();

		await fireEvent.click(await screen.findByRole('button', { name: 'Archive Counseling c1' }));

		await waitFor(() => expect(navigation.invalidate).toHaveBeenCalledWith(FILES_KEY));
		expect(navigation.invalidate).toHaveBeenCalledWith(COUNTS_KEY);
		expect(navigation.invalidate).toHaveBeenCalledTimes(2);
		expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/personnel/person-1/counseling-records/c1', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ action: 'archive' })
		});
	});
});

describe('Files tab upload flow', () => {
	it('uploads a dropped PDF as a counseling that defaults to the uploader as conductor', async () => {
		fetchMock.mockResolvedValueOnce(json(makeCounseling('c9', '2026-10-19')));
		mount();
		await screen.findByText('Counseling c1');

		await offer(pdf());
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('radio', { name: 'Counseling' }));
		await fireEvent.input(within(dialog).getByLabelText('Title'), { target: { value: 'October counseling' } });
		expect((within(dialog).getByLabelText('Conducted by') as HTMLInputElement).value).toBe('SSG Miller');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
		const body = request.body as FormData;
		expect(url).toBe('/org/org-1/api/personnel/person-1/counseling-records');
		expect(request.method).toBe('POST');
		expect(body.get('title')).toBe('October counseling');
		expect(body.get('conductedBy')).toBe('SSG Miller');
		expect((body.get('file') as File).name).toBe('da4856-oct.pdf');
		await waitFor(() => expect(navigation.invalidate).toHaveBeenCalledWith(FILES_KEY));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('uploads a dropped image as a document titled from its file name', async () => {
		fetchMock.mockResolvedValueOnce(json(makeDocument('d9')));
		mount();
		await screen.findByText('Counseling c1');

		await offer(png());
		const dialog = await screen.findByRole('dialog');

		expect(within(dialog).getByRole('radio', { name: 'Counseling' }).hasAttribute('disabled')).toBe(true);
		expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toBe('range card');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('/org/org-1/api/personnel/person-1/documents');
		expect((request.body as FormData).get('title')).toBe('range card');
		await waitFor(() => expect(navigation.invalidate).toHaveBeenCalledWith(FILES_KEY));
	});

	it('keeps every counseling entry and the file after a failed upload so the same draft can be retried', async () => {
		fetchMock.mockResolvedValueOnce(json({}, 500));
		mount();
		await screen.findByText('Counseling c1');
		await offer(pdf());
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('radio', { name: 'Counseling' }));
		await fireEvent.input(within(dialog).getByLabelText('Title'), { target: { value: 'October counseling' } });
		await fireEvent.input(within(dialog).getByLabelText('Summary'), { target: { value: 'Reviewed board prep.' } });
		await fireEvent.input(within(dialog).getByLabelText('Conducted by'), { target: { value: 'SFC Jones' } });

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));

		expect(await within(dialog).findByRole('alert')).toBeTruthy();
		expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toBe('October counseling');
		expect((within(dialog).getByLabelText('Summary') as HTMLTextAreaElement).value).toBe('Reviewed board prep.');
		expect((within(dialog).getByLabelText('Conducted by') as HTMLInputElement).value).toBe('SFC Jones');
		expect(within(dialog).getByText('da4856-oct.pdf')).toBeTruthy();

		fetchMock.mockResolvedValueOnce(json(makeCounseling('c9', '2026-10-19')));
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		const retry = (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as FormData;
		expect([retry.get('title'), retry.get('summary'), retry.get('conductedBy')]).toEqual([
			'October counseling',
			'Reviewed board prep.',
			'SFC Jones'
		]);
		expect((retry.get('file') as File).name).toBe('da4856-oct.pdf');
	});
});

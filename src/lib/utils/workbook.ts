import type ExcelJS from 'exceljs';
import { downloadBlob } from '$lib/utils/downloadBlob';
import { resolveExcelWorkbookConstructor } from '$lib/utils/excelWorkbook';

export const WORKBOOK_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type Workbook = ExcelJS.Workbook;
export type Worksheet = ExcelJS.Worksheet;
export type WorkbookBinary = ArrayBuffer | Uint8Array;
export type WorkbookColumn = Partial<ExcelJS.Column> & {
	header: string;
	key: string;
	width?: number;
};
export type WorkbookRow = Record<string, string | number | boolean | Date | null | undefined>;

export interface TableSheetOptions {
	name: string;
	columns: WorkbookColumn[];
	rows: WorkbookRow[];
	headerFillArgb?: string;
	freezeHeader?: boolean;
}

export async function createWorkbook(): Promise<Workbook> {
	const ExcelJS = await import('exceljs');
	const WorkbookConstructor = resolveExcelWorkbookConstructor<Workbook>(ExcelJS);
	const workbook = new WorkbookConstructor();
	workbook.creator = 'TroopToTask';
	workbook.created = new Date();
	workbook.modified = new Date();
	return workbook;
}

export function addTableSheet(workbook: Workbook, options: TableSheetOptions): Worksheet {
	const sheet = workbook.addWorksheet(options.name);
	sheet.columns = options.columns;
	sheet.addRows(options.rows.map(normalizeWorkbookRow));
	styleHeaderRow(sheet, options.headerFillArgb);
	if (options.freezeHeader ?? true) {
		sheet.views = [{ state: 'frozen', ySplit: 1 }];
	}
	return sheet;
}

function normalizeWorkbookRow(row: WorkbookRow): WorkbookRow {
	return Object.fromEntries(
		Object.entries(row).map(([key, value]) => [key, value === '' ? null : value])
	) as WorkbookRow;
}

export function styleHeaderRow(sheet: Worksheet, fillArgb = 'FFE8E8E8'): void {
	const headerRow = sheet.getRow(1);
	headerRow.font = { bold: true };
	headerRow.eachCell((cell) => {
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
	});
}

export async function writeWorkbookBuffer(workbook: Workbook): Promise<ArrayBuffer> {
	const buffer = (await workbook.xlsx.writeBuffer()) as WorkbookBinary;
	return toArrayBuffer(buffer);
}

export async function workbookBlob(workbook: Workbook): Promise<Blob> {
	const buffer = await writeWorkbookBuffer(workbook);
	return new Blob([buffer], { type: WORKBOOK_MIME_TYPE });
}

export async function downloadWorkbook(workbook: Workbook, filename: string): Promise<void> {
	downloadBlob(await workbookBlob(workbook), filename);
}

export function workbookBufferResponse(buffer: WorkbookBinary, filename: string, headers: HeadersInit = {}): Response {
	const arrayBuffer = toArrayBuffer(buffer);
	return new Response(new Uint8Array(arrayBuffer), {
		headers: {
			...headers,
			'Content-Type': WORKBOOK_MIME_TYPE,
			'Content-Disposition': contentDispositionAttachment(filename)
		}
	});
}

function toArrayBuffer(buffer: WorkbookBinary): ArrayBuffer {
	if (buffer instanceof ArrayBuffer) return buffer;
	return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

/**
 * An `attachment` header for any filename. A header value is Latin-1 at most, so a name with other characters
 * gets an ASCII `filename` fallback plus the exact name in `filename*` (RFC 6266, RFC 5987).
 */
export function contentDispositionAttachment(filename: string): string {
	const safe = [...filename]
		.map((char) => {
			const codePoint = char.codePointAt(0) ?? 0;
			const lonelySurrogate = codePoint >= 0xd800 && codePoint <= 0xdfff;
			return codePoint < 32 || codePoint === 127 || lonelySurrogate || char === '"' || char === '\\' ? '_' : char;
		})
		.join('');
	const ascii = safe
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.replace(/[^\x20-\x7e]|["\\]/g, '_');
	if (ascii === safe) return `attachment; filename="${safe}"`;
	const encoded = encodeURIComponent(safe).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

const DISPOSITION_PARAM = /;\s*([^\s=;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g;

/** The filename a `Content-Disposition` header names: `filename*` when it decodes, else `filename`, else `fallback`. */
export function filenameFromContentDisposition(disposition: string | null, fallback: string): string {
	const params = new Map<string, string>();
	for (const [, name, quoted, bare] of disposition?.matchAll(DISPOSITION_PARAM) ?? []) {
		const key = name.toLowerCase();
		if (!params.has(key)) params.set(key, quoted === undefined ? bare.trim() : quoted.replace(/\\(.)/g, '$1'));
	}
	const encoded = /^utf-8'[^']*'(.+)$/i.exec(params.get('filename*') ?? '')?.[1];
	if (encoded) {
		try {
			return decodeURIComponent(encoded);
		} catch {
			// A malformed `filename*` falls through to the plain `filename`.
		}
	}
	return params.get('filename') || fallback;
}

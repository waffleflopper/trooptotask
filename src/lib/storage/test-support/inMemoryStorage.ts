import type { StoragePort } from '$lib/storage/contracts';

interface StoredFile {
	bucket: string;
	path: string;
	data: File | Blob | ArrayBuffer;
}

export function createTestStoragePort(): StoragePort & { files: StoredFile[] } {
	const files: StoredFile[] = [];
	return {
		files,
		async upload(bucket: string, path: string, data: File | Blob | ArrayBuffer): Promise<void> {
			const idx = files.findIndex((f) => f.bucket === bucket && f.path === path);
			if (idx >= 0) files.splice(idx, 1);
			files.push({ bucket, path, data });
		},
		async remove(bucket: string, paths: string[]): Promise<void> {
			for (const p of paths) {
				const idx = files.findIndex((f) => f.bucket === bucket && f.path === p);
				if (idx >= 0) files.splice(idx, 1);
			}
		},
		async createSignedUrl(bucket: string, path: string, expiresInSeconds: number): Promise<string> {
			const exists = files.some((f) => f.bucket === bucket && f.path === path);
			if (!exists) throw new Error(`File not found: ${bucket}/${path}`);
			return `https://storage.test/${bucket}/${path}?expires=${expiresInSeconds}`;
		}
	};
}

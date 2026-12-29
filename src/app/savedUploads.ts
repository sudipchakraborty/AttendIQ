import type { SourceFiles } from '../features/payroll/types';

export type UploadKey = keyof SourceFiles;
export interface UploadHandle extends FileSystemFileHandle {
  queryPermission(options: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'read' }): Promise<PermissionState>;
}
export type SavedUpload = File | UploadHandle;
export type SavedUploads = Partial<Record<UploadKey, SavedUpload>>;

type LocalPicker = (options: {
  types?: { accept: Record<string, string[]> }[];
}) => Promise<UploadHandle[]>;

export async function browseUpload(
  fallback: () => void,
  select: (file: File, handle: UploadHandle) => void,
  accept?: Record<string, string[]>,
) {
  const picker = (window as Window & { showOpenFilePicker?: LocalPicker }).showOpenFilePicker;
  if (!picker) return fallback();
  try {
    const [handle] = await picker.call(window, accept ? { types: [{ accept }] } : {});
    if (handle) select(await handle.getFile(), handle);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) fallback();
  }
}

function openUploadStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('attendiq-uploads', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('uploads');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readUploads(workspace: string): Promise<SavedUploads> {
  const database = await openUploadStore();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction('uploads').objectStore('uploads').get(workspace);
      request.onsuccess = () => resolve(request.result ?? {});
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export async function saveUpload(
  workspace: string,
  key: UploadKey,
  upload: SavedUpload | undefined,
): Promise<void> {
  const database = await openUploadStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('uploads', 'readwrite');
      const store = transaction.objectStore('uploads');
      const request = store.get(workspace);
      request.onsuccess = () => {
        const uploads: SavedUploads = request.result ?? {};
        if (upload) uploads[key] = upload;
        else delete uploads[key];
        if (Object.keys(uploads).length) store.put(uploads, workspace);
        else store.delete(workspace);
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function reopenUpload(upload: SavedUpload, interactive = false): Promise<File> {
  if (upload instanceof File) return upload;
  try {
    const options = { mode: 'read' } as const;
    if (
      interactive &&
      upload.queryPermission &&
      (await upload.queryPermission(options)) !== 'granted'
    )
      await upload.requestPermission(options);
    return await upload.getFile();
  } catch {
    throw new Error(
      `Can't reopen "${upload.name}". Allow file access using Report, or select the file again if it moved.`,
    );
  }
}

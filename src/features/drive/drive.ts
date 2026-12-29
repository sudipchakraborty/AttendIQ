export type DriveKind = 'attendance' | 'salary';
export interface DriveFile {
  id: string;
  name: string;
}
export interface DriveListing extends DriveFile {
  sheet: boolean;
  live: boolean;
}
export interface DriveSettings {
  link: string;
  attendance?: DriveFile;
  salary?: DriveFile;
}
export type ReportRow = (string | number | null)[];

const storageKey = 'attendiq.drive';
const linkPattern = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec\?key=[0-9a-f]{48}$/;
const isFile = (file: unknown): file is DriveFile =>
  typeof (file as DriveFile)?.id === 'string' && typeof (file as DriveFile)?.name === 'string';

/** @brief Read the Drive link and chosen files remembered in this browser. */
export function readDriveSettings(): DriveSettings {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
    if (!linkPattern.test(saved?.link)) return { link: '' };
    return {
      link: saved.link,
      attendance: isFile(saved.attendance) ? saved.attendance : undefined,
      salary: isFile(saved.salary) ? saved.salary : undefined,
    };
  } catch {
    return { link: '' };
  }
}

/** @brief Remember the Drive link and chosen files in this browser only. */
export function saveDriveSettings(settings: DriveSettings) {
  try {
    if (settings.link) window.localStorage.setItem(storageKey, JSON.stringify(settings));
    else window.localStorage.removeItem(storageKey);
  } catch {
    // The connection still works until this page closes when browser storage is unavailable.
  }
}

async function request<T>(link: string, action: string, payload: object = {}): Promise<T> {
  if (!linkPattern.test(link)) throw new Error('Paste the complete private Drive link.');
  const [url, key] = link.split('?key=');
  let reply: { ok: boolean; data: T; error?: string };
  try {
    // A plain text body avoids a CORS preflight, which Apps Script cannot answer.
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'omit',
      body: JSON.stringify({ ...payload, key, action }),
    });
    reply = await response.json();
  } catch {
    throw new Error('Google Drive could not be reached. Check the internet connection and retry.');
  }
  if (!reply.ok) throw new Error(reply.error || 'Google Drive could not complete the request.');
  return reply.data;
}

export const listDriveFiles = (link: string) => request<DriveListing[]>(link, 'list');

/** @brief Download the current contents of a chosen Drive file. */
export async function fetchDriveFile(link: string, file: DriveFile, kind: DriveKind) {
  const { name, text, base64 } = await request<{ name: string; text?: string; base64?: string }>(
    link,
    'file',
    { id: file.id, kind },
  );
  const content = base64 ? Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)) : (text ?? '');
  return new File([content], name);
}

/** @brief Store daily entries and salary totals in the AttendIQ Report Sheet. */
export const saveDriveReport = (link: string, entries: ReportRow[], salaries: ReportRow[]) =>
  request<{ url: string }>(link, 'save', { entries, salaries });

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import type { PayrollSources, SetupValues, SourceFiles } from '../features/payroll/types';
import { loadPayrollSources } from '../features/payroll/sources';
import { errorMessage } from '../shared/format';
import { readUploads, reopenUpload, saveUpload } from './savedUploads';
import type { SavedUploads, UploadHandle, UploadKey } from './savedUploads';
import { fetchDriveFile, readDriveSettings, saveDriveSettings } from '../features/drive/drive';
import type { DriveFile, DriveKind, DriveSettings } from '../features/drive/drive';
import { localCalculations } from './runtime';

const initialValues: SetupValues = {
  dateRange: { start: '2026-10-01', end: '2026-10-31' },
  weeklyLeave: ['Sun'],
  holidays: [
    { date: '2026-10-10', purpose: '' },
    { date: '2026-10-12', purpose: '' },
  ],
  holidayMode: 'manual',
  officeStart: '09:30',
  officeEnd: '18:30',
  breakMinutes: 30,
};
const officeHoursKey = 'attendiq.officeHours';
const validTime = (time: unknown): time is string =>
  typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
const validBreak = (minutes: unknown): minutes is number =>
  typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0 && minutes <= 240;

function readSetupValues(): SetupValues {
  try {
    const stored = JSON.parse(window.localStorage.getItem(officeHoursKey) ?? 'null');
    return {
      ...initialValues,
      dateRange: stored?.dateRange ?? initialValues.dateRange,
      weeklyLeave: stored?.weeklyLeave ?? initialValues.weeklyLeave,
      holidays: stored?.holidays ?? initialValues.holidays,
      holidayMode: stored?.holidayMode === 'file' ? 'file' : 'manual',
      officeStart: validTime(stored?.officeStart) ? stored.officeStart : initialValues.officeStart,
      officeEnd: validTime(stored?.officeEnd) ? stored.officeEnd : initialValues.officeEnd,
      breakMinutes: validBreak(stored?.breakMinutes)
        ? stored.breakMinutes
        : initialValues.breakMinutes,
    };
  } catch {
    return initialValues;
  }
}
interface Workspace {
  values: SetupValues;
  update: (patch: Partial<SetupValues>) => void;
  files: SourceFiles;
  setFile: (key: UploadKey, file: File | null, handle?: UploadHandle) => void;
  drive: DriveSettings;
  setDrive: (settings: DriveSettings) => void;
  setDriveFile: (kind: DriveKind, file?: DriveFile) => void;
  sources: PayrollSources | null;
  busy: boolean;
  error: string;
  restoring: boolean;
  reopenReport: boolean;
  prepare: (interactive?: boolean) => Promise<boolean>;
  invalidate: () => void;
}
const Context = createContext<Workspace | null>(null);
export function WorkspaceProvider({
  children,
  workspace,
}: PropsWithChildren<{ workspace: string }>) {
  const [values, setValues] = useState(readSetupValues);
  const { officeStart, officeEnd, breakMinutes } = values;
  useEffect(() => {
    if (!validTime(officeStart) || !validTime(officeEnd) || !validBreak(breakMinutes)) return;
    try {
      window.localStorage.setItem(officeHoursKey, JSON.stringify(values));
    } catch {
      // Office hours still work in memory when browser storage is unavailable.
    }
  }, [values, officeStart, officeEnd, breakMinutes]);
  const [files, setFiles] = useState<SourceFiles>({
    attendance: null,
    salary: null,
    holiday: null,
  });
  const [drive, setDriveState] = useState<DriveSettings>(() =>
    localCalculations ? readDriveSettings() : { link: '' },
  );
  const [sources, setSources] = useState<PayrollSources | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [restoring, setRestoring] = useState(true);
  const [reopenReport, setReopenReport] = useState(false);
  const uploads = useRef<SavedUploads>({});
  const pendingWrite = useRef(Promise.resolve());
  const changedUploads = useRef(new Set<UploadKey>());
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const saved = await readUploads(workspace);
        const entries = Object.entries(saved) as [
          UploadKey,
          NonNullable<SavedUploads[UploadKey]>,
        ][];
        const restored = await Promise.all(
          entries.map(async ([key, upload]) => {
            try {
              return { key, upload, file: await reopenUpload(upload), error: '' };
            } catch (error) {
              return { key, upload, file: new File([], upload.name), error: errorMessage(error) };
            }
          }),
        );
        if (!active) return;
        const untouched = restored.filter(({ key }) => !changedUploads.current.has(key));
        for (const { key, upload } of untouched) uploads.current[key] = upload;
        setFiles((previous) => ({
          ...previous,
          ...Object.fromEntries(untouched.map(({ key, file }) => [key, file])),
        }));
        const chosen: DriveSettings = localCalculations ? readDriveSettings() : { link: '' };
        const unavailable = untouched.find(
          ({ error, key }) =>
            error &&
            !(key !== 'holiday' && chosen[key]) &&
            (key !== 'holiday' || readSetupValues().holidayMode === 'file'),
        );
        if (unavailable) setError(unavailable.error);
        else if (
          !changedUploads.current.size &&
          (chosen.attendance || chosen.salary || saved.attendance || saved.salary)
        )
          setReopenReport(true);
      } catch {
        if (active) setStorageError('Saved files could not be loaded in this browser.');
      } finally {
        if (active) setRestoring(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [workspace]);
  const update = (patch: Partial<SetupValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setSources(null);
  };
  const setDrive = (settings: DriveSettings) => {
    saveDriveSettings(settings);
    setDriveState(settings);
    setSources(null);
    setError('');
  };
  const setFile = (key: UploadKey, file: File | null, handle?: UploadHandle) => {
    changedUploads.current.add(key);
    // The latest choice wins, so a computer file replaces a Drive file of the same kind.
    if (file && key !== 'holiday' && drive[key]) setDrive({ ...drive, [key]: undefined });
    const upload = handle ?? file ?? undefined;
    if (upload) uploads.current[key] = upload;
    else delete uploads.current[key];
    pendingWrite.current = pendingWrite.current.then(async () => {
      try {
        await saveUpload(workspace, key, upload);
        setStorageError('');
      } catch {
        setStorageError('Files could not be saved for next time in this browser.');
      }
    });
    setFiles((current) => ({ ...current, [key]: file }));
    setSources(null);
    setError('');
  };
  const setDriveFile = (kind: DriveKind, file?: DriveFile) => {
    if (file) setFile(kind, null);
    setDrive({ ...drive, [kind]: file });
  };
  const prepare = useCallback(
    async (interactive = false) => {
      if (restoring) return false;
      setReopenReport(false);
      setError('');
      setBusy(true);
      try {
        if (
          !values.dateRange.start ||
          !values.dateRange.end ||
          values.dateRange.end < values.dateRange.start
        )
          throw new Error('Choose a valid report date range.');
        if (!validTime(values.officeStart) || !validTime(values.officeEnd))
          throw new Error('Enter valid office start and end times.');
        if (values.officeEnd <= values.officeStart)
          throw new Error('Office end time must be later than start time.');
        if (!validBreak(values.breakMinutes))
          throw new Error('Tiffin break must be between 0 and 240 minutes.');
        const minutes = (time: string) => {
          const [h, m] = time.split(':').map(Number);
          return h * 60 + m;
        };
        if (minutes(values.officeEnd) - minutes(values.officeStart) <= values.breakMinutes)
          throw new Error('Tiffin break must be shorter than office hours.');
        if (values.holidayMode === 'file' && !files.holiday)
          throw new Error('Please select a holiday file.');
        if (
          values.holidayMode === 'manual' &&
          values.holidays.some((row) => row.purpose?.trim() && !row.date)
        )
          throw new Error('Select a date for each holiday with a purpose.');
        const resolveFile = (key: UploadKey) => {
          const chosen = key !== 'holiday' && drive[key];
          if (chosen) return fetchDriveFile(drive.link, chosen, key);
          const upload = uploads.current[key];
          return upload ? reopenUpload(upload, interactive) : files[key];
        };
        const [attendance, salary, holiday] = await Promise.all([
          resolveFile('attendance'),
          resolveFile('salary'),
          values.holidayMode === 'file' ? resolveFile('holiday') : null,
        ]);
        setSources(await loadPayrollSources(attendance, salary, holiday));
        return true;
      } catch (error) {
        setError(errorMessage(error));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [drive, files, restoring, values],
  );
  return (
    <Context.Provider
      value={{
        values,
        update,
        files,
        setFile,
        drive,
        setDrive,
        setDriveFile,
        sources,
        busy,
        error: error || storageError,
        restoring,
        reopenReport,
        prepare,
        invalidate: () => setSources(null),
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useWorkspace() {
  const context = useContext(Context);
  if (!context) throw new Error('Workspace provider missing');
  return context;
}

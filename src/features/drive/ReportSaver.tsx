import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Link } from '@mui/material';
import { errorMessage } from '../../shared/format';
import { calculateEmployeeReport } from '../payroll/payroll';
import type { PayrollSources, SetupValues } from '../payroll/types';
import { saveDriveReport } from './drive';
import type { ReportRow } from './drive';

/** @brief Build Sheet rows for every employee in one report period. */
export function reportRows(
  sources: PayrollSources,
  values: SetupValues,
  range: { start: string; end: string },
) {
  const entries: ReportRow[] = [];
  const salaries: ReportRow[] = [];
  const settings = { ...values, holidays: sources.holidays ?? values.holidays };
  for (const person of sources.employees) {
    const report = calculateEmployeeReport(
      person,
      sources.punches,
      range.start,
      range.end,
      settings,
    );
    for (const row of report.rows)
      entries.push([
        row.date,
        person.id,
        person.name,
        row.start,
        row.exit,
        row.hours,
        row.salary,
        row.status,
        row.punches.join(' / '),
      ]);
    salaries.push([
      range.start,
      range.end,
      person.id,
      person.name,
      person.monthlySalary,
      report.totalHours,
      report.totalSalary,
      report.sundayPay,
      report.leavePay,
      report.grandTotalSalary,
      report.missingDays,
      report.incompleteDays,
    ]);
  }
  return { entries, salaries };
}

/** @brief Save the opened report to Drive automatically, and other periods on request. */
export function ReportSaver({
  link,
  sources,
  values,
  range,
}: {
  link: string;
  sources: PayrollSources;
  values: SetupValues;
  range: { start: string; end: string };
}) {
  const [state, setState] = useState<{ status: 'saving' | 'saved' | 'error'; text: string }>({
    status: 'saving',
    text: '',
  });
  const savedFor = useRef<PayrollSources | null>(null);
  const [savedRange, setSavedRange] = useState('');
  const save = useCallback(
    async (period: { start: string; end: string }) => {
      setState({ status: 'saving', text: '' });
      try {
        const { entries, salaries } = reportRows(sources, values, period);
        const { url } = await saveDriveReport(link, entries, salaries);
        setSavedRange(`${period.start}/${period.end}`);
        setState({ status: 'saved', text: url });
      } catch (reason) {
        setState({ status: 'error', text: errorMessage(reason) });
      }
    },
    [link, sources, values],
  );
  useEffect(() => {
    if (savedFor.current === sources) return;
    savedFor.current = sources;
    void save(values.dateRange);
  }, [save, sources, values.dateRange]);
  const current = savedRange === `${range.start}/${range.end}`;
  return (
    <Alert
      severity={state.status === 'error' ? 'error' : current ? 'success' : 'info'}
      sx={{ mb: 2.5 }}
      action={
        state.status !== 'saving' &&
        (state.status === 'error' || !current) && (
          <Button color="inherit" size="small" onClick={() => void save(range)}>
            Save to Drive
          </Button>
        )
      }
    >
      {state.status === 'saving' && 'Saving this report to Google Drive…'}
      {state.status === 'error' && `Report not saved to Google Drive. ${state.text}`}
      {state.status === 'saved' &&
        (current ? (
          <>
            All employees saved in{' '}
            <Link href={state.text} target="_blank" rel="noreferrer" color="inherit">
              AttendIQ Report
            </Link>
            .
          </>
        ) : (
          'This period is not saved in Google Drive yet.'
        ))}
    </Alert>
  );
}

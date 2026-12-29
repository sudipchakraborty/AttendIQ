import type { PayrollSources } from './types';
import { matchEmployees, parseAttendance, parseHolidays } from './payroll';
import { readSalaryFile } from './salaryFile';

/**
 * @brief Read user-selected report inputs entirely in browser memory.
 * @param attendance Optional attendance text file when a salary list is supplied.
 * @param salary Optional salary file; absent rates remain unavailable.
 * @param holiday Optional holiday TXT/CSV file.
 * @returns Parsed inputs for the reusable attendance and leave calculation engine.
 */
export async function loadLocalSources(
  attendance: File | null,
  salary: File | null,
  holiday: File | null,
): Promise<PayrollSources> {
  if (!attendance && !salary)
    throw new Error('Upload an attendance or salary file to open your report.');
  if (attendance && !/\.txt$/i.test(attendance.name)) throw new Error('Use a TXT attendance file.');
  if (holiday && !/\.(txt|csv)$/i.test(holiday.name))
    throw new Error('Use a TXT or CSV holiday file with YYYY-MM-DD dates, one per line.');
  const punches = attendance ? parseAttendance(await attendance.text()) : [];
  if (attendance && !punches.length)
    throw new Error('The attendance file has no employee punches.');
  const salaries = salary ? await readSalaryFile(salary) : [];
  return {
    punches,
    employees: matchEmployees(punches, salaries),
    holidays: holiday ? parseHolidays(await holiday.text()) : undefined,
    attendanceSource: attendance?.name ?? 'Not supplied',
    salarySource: salary?.name || 'Not supplied',
  };
}

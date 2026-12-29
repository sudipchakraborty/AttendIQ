import type { Element } from '@xmldom/xmldom';
import { parseSalaries } from './payroll';
import type { SalaryEntry } from './types';

const nameHeaders = new Set(['name', 'employee', 'employee name', 'staff name', 'full name']);
const salaryHeaders = new Set(['salary', 'monthly salary', 'monthly pay']);

function salaryLines(rows: unknown[][]): string[] {
  const cells = rows
    .map((row) => Array.from(row, (value) => String(value ?? '').trim()))
    .filter((row) => row.some(Boolean));
  const headers = (cells[0] ?? []).map((cell) => cell.toLowerCase().replace(/\s+/g, ' '));
  const nameIndex = headers.findIndex((cell) => nameHeaders.has(cell));
  const salaryIndex = headers.findIndex((cell) => salaryHeaders.has(cell));
  const hasHeaders = nameIndex >= 0 && salaryIndex >= 0;
  return (hasHeaders ? cells.slice(1) : cells).map((row, index) => {
    if (hasHeaders) {
      const name = row[nameIndex];
      const salary = row[salaryIndex];
      if (name && salary) return `${name}\t${salary}`;
    } else {
      const values = row.filter(Boolean);
      if (values.length === 1) return values[0];
      if (values.length === 2) return values.join('\t');
    }
    throw new Error(
      `Invalid salary row ${index + (hasHeaders ? 2 : 1)}. Use employee name and monthly salary columns.`,
    );
  });
}

async function spreadsheetLines(data: Uint8Array | string): Promise<string[]> {
  const { read, utils } = await import('xlsx');
  const workbook = read(data, { raw: true, type: typeof data === 'string' ? 'string' : 'array' });
  const sheets = workbook.SheetNames.map((name) => ({
    name,
    rows: utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
      header: 1,
      blankrows: false,
    }),
  }));
  const sheet =
    sheets.find(({ name, rows }) => /salar|payroll/i.test(name) && rows.length) ??
    sheets.find(({ rows }) => rows.length);
  return salaryLines(sheet?.rows ?? []);
}

async function wordLines(xml: string): Promise<string[]> {
  const { DOMParser } = await import('@xmldom/xmldom');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const body = document.getElementsByTagNameNS('*', 'body').item(0);
  if (!body) throw new Error('The Word salary file has no document body.');

  function paragraphText(paragraph: Element): string {
    return Array.from(paragraph.childNodes)
      .map((node) => {
        if (node.nodeType !== 1) return '';
        const element = node as Element;
        if (element.localName === 't') return element.textContent ?? '';
        if (element.localName === 'tab') return '\t';
        if (element.localName === 'br' || element.localName === 'cr') return '\n';
        return paragraphText(element);
      })
      .join('');
  }

  const lines: string[] = [];
  for (const block of Array.from(body.childNodes)) {
    if (block.nodeType !== 1) continue;
    const element = block as Element;
    if (element.localName === 'p') lines.push(...paragraphText(element).split('\n'));
    if (element.localName === 'tbl') {
      const rows = Array.from(element.getElementsByTagNameNS('*', 'tr'), (row) =>
        Array.from(row.getElementsByTagNameNS('*', 'tc'), (cell) =>
          Array.from(cell.getElementsByTagNameNS('*', 'p'), paragraphText).join(' '),
        ),
      );
      lines.push(...salaryLines(rows));
    }
  }
  return salaryLines(lines.map((line) => line.split('\t')));
}

export async function readSalaryFile(file: File): Promise<SalaryEntry[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = file.name.split('.').pop()?.toLowerCase();
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const excel = ['xls', 'xlsx', 'xlsm', 'xlsb', 'ods'].includes(extension ?? '');
  const compound = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (extension === 'doc') throw new Error('Save the Word salary file as DOCX and reselect it.');

  let lines: string[];
  if (zipped && !excel) {
    const { default: JSZip } = await import('jszip');
    const archive = await JSZip.loadAsync(bytes);
    const word = archive.file('word/document.xml');
    if (word) lines = await wordLines(await word.async('string'));
    else if (archive.file('xl/workbook.xml') || archive.file('xl/workbook.bin'))
      lines = await spreadsheetLines(bytes);
    else throw new Error('The salary file must contain a Word document or an Excel workbook.');
  } else if (excel || compound) {
    lines = await spreadsheetLines(bytes);
  } else {
    if (extension === 'docx')
      throw new Error('The Word salary file could not be read. Select a valid DOCX file.');
    const encoding =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? 'utf-16le'
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? 'utf-16be'
          : 'utf-8';
    let content: string;
    try {
      content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      throw new Error(
        'The salary file could not be read. Use a Word, Excel, CSV or text salary list.',
      );
    }
    if (content.includes('\0'))
      throw new Error(
        'The salary file could not be read. Use a Word, Excel, CSV or text salary list.',
      );
    lines =
      extension === 'csv'
        ? await spreadsheetLines(content)
        : salaryLines(content.split(/\r?\n/).map((line) => line.split('\t')));
  }
  return parseSalaries(lines.join('\n'));
}

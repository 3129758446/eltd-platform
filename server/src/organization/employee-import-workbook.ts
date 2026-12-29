// 解析员工导入工作簿并检查压缩内容、表头及单元格，返回可处理的员工或逐行校验错误。
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Workbook } from 'exceljs';
import { Readable } from 'node:stream';
import { Entry, fromBuffer, ZipFile } from 'yauzl';
import { apiError } from '../auth/auth.errors';
import { CreateEmployeeDto } from './organization.dto';

export const workbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const importHeader = ['工号', '姓名', '部门 ID', '岗位 ID'];
export const importSheet = '员工导入';
const maxExpanded = 24 * 1024 * 1024;
const invalidWorkbook = () => apiError(422, 'IMPORT_INVALID_WORKBOOK', '请使用员工导入模板，最多填写 5000 行');
export type ImportRow = { line: number; values: string[]; employee?: CreateEmployeeDto };

// 以受控方式打开工作簿的 ZIP 容器。
function openArchive(bytes: Buffer) {
  return new Promise<ZipFile>((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) reject(error ?? invalidWorkbook());
      else resolve(zip);
    });
  });
}

// 先验证归档条目和解压规模，再交给工作簿解析器。
async function verifyArchive(bytes: Buffer) {
  const zip = await openArchive(bytes);
  try {
    await new Promise<void>((resolve, reject) => {
      const seen = new Set<string>();
      let expanded = 0;
      zip.on('error', reject);
      zip.on('end', () => seen.has('[Content_Types].xml') && seen.has('xl/workbook.xml') ? resolve() : reject(invalidWorkbook()));
      zip.on('entry', (entry: Entry) => {
        const name = entry.fileName;
        if (seen.size >= 256 || seen.has(name) || entry.isEncrypted() ||
          /^xl\/(?:vba|embeddings\/|externalLinks\/)/i.test(name) || entry.uncompressedSize > maxExpanded - expanded) {
          reject(invalidWorkbook());
          return;
        }
        seen.add(name);
        if (name.endsWith('/')) { zip.readEntry(); return; }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) { reject(error ?? invalidWorkbook()); return; }
          // 核对实际解压字节数，避免只检查 ZIP 中声明的文件体积。
          stream.on('data', (chunk: Buffer) => {
            expanded += chunk.length;
            if (expanded > maxExpanded) stream.destroy(invalidWorkbook());
          });
          stream.once('error', reject);
          stream.once('end', () => zip.readEntry());
        });
      });
      zip.readEntry();
    });
  } finally { zip.close(); }
}

// 读取约定工作表和字段，将其转换成导入 Worker 可处理的行。
export async function readEmployeeWorkbook(bytes: Buffer): Promise<ImportRow[]> {
  try {
    await verifyArchive(bytes);
    const workbook = new Workbook();
    await workbook.xlsx.read(Readable.from([bytes]), {
      ignoreNodes: ['dataValidations', 'conditionalFormatting', 'drawing', 'legacyDrawing', 'extLst'],
    });
    const sheet = workbook.getWorksheet(importSheet);
    if (!sheet || sheet.rowCount > 5001 || sheet.columnCount !== importHeader.length ||
      importHeader.some((name, index) => sheet.getRow(1).getCell(index + 1).value !== name)) throw invalidWorkbook();
    const rows: ImportRow[] = [];
    sheet.eachRow((row, line) => {
      if (line === 1) return;
      const cells = importHeader.map((_, index) => row.getCell(index + 1).value);
      if (cells.every((cell) => cell === null || typeof cell === 'string' && !cell.trim())) return;
      const values = cells.map((cell) => typeof cell === 'string' ? cell.trim().slice(0, 500) :
        typeof cell === 'number' ? String(cell) : '');
      const [employeeNo, displayName, deptId, positionId] = cells;
      // 工号使用文本以保留前导零，公式、超链接和富文本单元格一律判为行错误。
      const employee = plainToInstance(CreateEmployeeDto, { employeeNo, displayName, deptId, positionId });
      rows.push({ line, values, employee: validateSync(employee).length ? undefined : employee });
    });
    if (!rows.length) throw invalidWorkbook();
    return rows;
  } catch {
    throw invalidWorkbook();
  }
}

import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

export interface ExportTable {
  title: string;
  headers: string[];
  rows: Array<Array<string | number>>;
}

export type ReportExportFormat = "csv" | "excel" | "pdf";

/** Escapes a cell per RFC 4180 — wraps in quotes (doubling any embedded quote) whenever the value contains a comma, quote or newline. */
function csvCell(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function renderCsv(table: ExportTable): Buffer {
  const lines = [table.headers.map(csvCell).join(","), ...table.rows.map((row) => row.map(csvCell).join(","))];
  return Buffer.from(lines.join("\r\n"), "utf8");
}

export async function renderExcel(table: ExportTable): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  // Sheet names are capped at 31 characters by the xlsx format itself.
  const sheet = workbook.addWorksheet(table.title.slice(0, 31));
  sheet.addRow(table.headers).font = { bold: true };
  for (const row of table.rows) sheet.addRow(row);
  sheet.columns.forEach((column) => {
    column.width = 20;
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

const PDF_MARGIN = 40;
const PDF_HEADER_FONT_SIZE = 10;
const PDF_ROW_FONT_SIZE = 9;

/** A deliberately simple column layout — pdfkit has no native table primitive, and a basic tabular report (this task's own ask) doesn't need one. */
export async function renderPdf(table: ExportTable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: PDF_MARGIN, size: "A4", layout: "landscape" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(16).text(table.title, { underline: true });
    doc.moveDown();

    const usableWidth = doc.page.width - PDF_MARGIN * 2;
    const columnWidth = usableWidth / table.headers.length;

    doc.fontSize(PDF_HEADER_FONT_SIZE).font("Helvetica-Bold");
    let y = doc.y;
    table.headers.forEach((header, i) => doc.text(header, PDF_MARGIN + i * columnWidth, y, { width: columnWidth }));
    doc.moveDown();

    doc.fontSize(PDF_ROW_FONT_SIZE).font("Helvetica");
    for (const row of table.rows) {
      y = doc.y;
      row.forEach((cell, i) => doc.text(String(cell), PDF_MARGIN + i * columnWidth, y, { width: columnWidth }));
      doc.moveDown();
    }

    doc.end();
  });
}

export async function renderTable(table: ExportTable, format: ReportExportFormat): Promise<Buffer> {
  switch (format) {
    case "csv":
      return renderCsv(table);
    case "excel":
      return renderExcel(table);
    case "pdf":
      return renderPdf(table);
  }
}

export function fileExtensionFor(format: ReportExportFormat): string {
  switch (format) {
    case "csv":
      return "csv";
    case "excel":
      return "xlsx";
    case "pdf":
      return "pdf";
  }
}

export function contentTypeFor(format: ReportExportFormat): string {
  switch (format) {
    case "csv":
      return "text/csv";
    case "excel":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "pdf":
      return "application/pdf";
  }
}

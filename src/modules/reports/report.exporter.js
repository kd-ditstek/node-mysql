'use strict';

const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const { toCsv } = require('../../utils/csv');

const FORMATS = {
  csv: { mime: 'text/csv', ext: 'csv' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  pdf: { mime: 'application/pdf', ext: 'pdf' },
};

async function toXlsx(title, columns, rows, summary) {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: Math.max(12, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  rows.forEach((r) => ws.addRow(r));
  if (summary) {
    const s = wb.addWorksheet('Summary');
    s.columns = [
      { header: 'Metric', key: 'k', width: 24 },
      { header: 'Value', key: 'v', width: 32 },
    ];
    s.getRow(1).font = { bold: true };
    Object.entries(summary).forEach(([k, v]) => s.addRow({ k, v }));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function toPdf(title, columns, rows, summary) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const colWidth = width / columns.length;
    const bottom = doc.page.height - doc.page.margins.bottom;

    doc.fontSize(16).text(title);
    doc.fontSize(9).fillColor('#555').text(`Generated ${new Date().toISOString()}`);
    if (summary)
      doc.text(
        Object.entries(summary)
          .map(([k, v]) => `${k}: ${v}`)
          .join('   '),
      );
    doc.moveDown().fillColor('#000');

    const drawRow = (values, bold) => {
      if (doc.y + 16 > bottom) doc.addPage();
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      values.forEach((v, i) =>
        doc.text(String(v ?? ''), left + i * colWidth, y, { width: colWidth - 4, ellipsis: true, lineBreak: false }),
      );
      doc.y = y + 14;
      doc.x = left;
    };
    drawRow(
      columns.map((c) => c.header),
      true,
    );
    rows.forEach((r) => drawRow(columns.map((c) => r[c.key])));
    if (!rows.length) doc.font('Helvetica-Oblique').text('No data for the selected filters.');
    doc.end();
  });
}

/** @returns {Promise<{buffer: Buffer, mime: string, filename: string}>} */
async function render(format, { key, name, columns, rows, summary }) {
  const def = FORMATS[format];
  if (!def) throw new Error(`Unsupported export format ${format}`);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  let buffer;
  if (format === 'csv') buffer = Buffer.from(toCsv(columns, rows), 'utf8');
  else if (format === 'xlsx') buffer = await toXlsx(name, columns, rows, summary);
  else buffer = await toPdf(name, columns, rows, summary);
  return { buffer, mime: def.mime, filename: `${key}-report-${stamp}.${def.ext}` };
}

module.exports = { render, FORMATS };

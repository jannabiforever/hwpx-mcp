import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import JSZip from 'jszip';
import { HwpxDocument } from './HwpxDocument';

/**
 * Build a minimal HWPX buffer with two top-level paragraphs.
 */
async function createTestHwpxBuffer(): Promise<Buffer> {
  const zip = new JSZip();

  const headerXml = `<?xml version="1.0" encoding="UTF-8"?>
<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head">
  <hh:docInfo><hh:title>Equation Test</hh:title></hh:docInfo>
</hh:head>`;

  const sectionXml = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="1" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>First</hp:t></hp:run></hp:p>
  <hp:p id="2" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>Second</hp:t></hp:run></hp:p>
</hs:sec>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`;

  zip.file('Contents/header.xml', headerXml);
  zip.file('Contents/section0.xml', sectionXml);
  zip.file('[Content_Types].xml', contentTypesXml);

  return await zip.generateAsync({ type: 'nodebuffer' });
}

describe('HwpxDocument - insertEquation persistence', () => {
  let testFilePath: string;

  beforeEach(async () => {
    const buffer = await createTestHwpxBuffer();
    testFilePath = path.join(__dirname, '..', 'test-equation.hwpx');
    fs.writeFileSync(testFilePath, buffer);
  });

  afterEach(() => {
    if (fs.existsSync(testFilePath)) fs.unlinkSync(testFilePath);
  });

  it('persists a display equation to XML and survives reload', async () => {
    const doc = await HwpxDocument.createFromBuffer('eq-1', testFilePath, fs.readFileSync(testFilePath));

    const before = doc.getEquations().length;
    const result = doc.insertEquation(0, 0, 'x < y & z');
    expect(result).not.toBeNull();

    const savedBuffer = await doc.save();

    // The saved XML must actually contain the equation (the previous bug was a no-op).
    const savedZip = await JSZip.loadAsync(savedBuffer);
    const savedSection = await savedZip.file('Contents/section0.xml')?.async('string');
    expect(savedSection).toContain('<hp:equation');
    expect(savedSection).toContain('lineMode="0"');
    expect(savedSection).toContain('<hp:script>');
    // Script special characters must be XML-escaped.
    expect(savedSection).toContain('x &lt; y &amp; z');
    // The equation must be wrapped in <hp:run> (HWPML requirement, same as images).
    expect(savedSection).toMatch(/<hp:run[^>]*>\s*<hp:equation/);

    // Reload from the saved buffer and confirm the equation round-trips.
    const doc2 = await HwpxDocument.createFromBuffer('eq-1b', testFilePath, savedBuffer);
    const equations = doc2.getEquations();
    expect(equations.length).toBe(before + 1);
    expect(equations.some(e => e.script === 'x < y & z')).toBe(true);
  });

  it('honors the inline flag (lineMode="1")', async () => {
    const doc = await HwpxDocument.createFromBuffer('eq-2', testFilePath, fs.readFileSync(testFilePath));

    doc.insertEquation(0, 0, 'a over b', true);
    const savedBuffer = await doc.save();

    const savedZip = await JSZip.loadAsync(savedBuffer);
    const savedSection = await savedZip.file('Contents/section0.xml')?.async('string');
    expect(savedSection).toContain('lineMode="1"');

    const doc2 = await HwpxDocument.createFromBuffer('eq-2b', testFilePath, savedBuffer);
    const eq = doc2.getEquations().find(e => e.script === 'a over b');
    expect(eq).toBeDefined();
  });

  it('defaults to a display equation (lineMode="0") when inline is omitted', async () => {
    const doc = await HwpxDocument.createFromBuffer('eq-3', testFilePath, fs.readFileSync(testFilePath));

    doc.insertEquation(0, 1, 'E = m c ^2');
    const savedBuffer = await doc.save();

    const savedZip = await JSZip.loadAsync(savedBuffer);
    const savedSection = await savedZip.file('Contents/section0.xml')?.async('string');
    expect(savedSection).toContain('lineMode="0"');
    expect(savedSection).not.toContain('lineMode="1"');
  });
});

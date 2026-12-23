import { makeZip } from './archive/test-zip.ts';

/** Office files as small as they can be, for tests that hide something in one. */

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const P = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ${R}`;
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES =
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';

type Parts = Record<string, string | Buffer>;

export function makeOffice(parts: Parts): Buffer {
  const all: Parts = { '[Content_Types].xml': TYPES, ...parts };
  return makeZip(...Object.entries(all).map(([name, content]) => ({ name, content })));
}

/** A paragraph. Each text gets a run of its own, as when their formatting differs. */
export const paragraph = (...texts: string[]) =>
  `<w:p>${texts.map((text) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`).join('')}</w:p>`;

export const makeWord = (body: string, parts: Parts = {}) =>
  makeOffice({
    'word/document.xml': `<w:document ${W}><w:body>${body}</w:body></w:document>`,
    ...parts,
  });

const links = (type: string, targets: readonly string[]) =>
  `<Relationships xmlns="${RELATIONSHIPS}">${targets
    .map(
      (target, index) =>
        `<Relationship Id="r${index}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`,
    )
    .join('')}</Relationships>`;

/** The parts that give a Word file a comment. */
export const wordComments = (text: string): Parts => ({
  'word/_rels/document.xml.rels': links('comments', ['comments.xml']),
  'word/comments.xml': `<w:comments ${W}><w:comment w:id="0">${paragraph(text)}</w:comment></w:comments>`,
});

/** A workbook. Its sheets have one cell each, and those whose name starts with `~` are hidden. */
export function makeWorkbook(sheets: Record<string, string>): Buffer {
  const names = Object.keys(sheets);
  const list = names.map((name, index) => {
    const state = name.startsWith('~') ? ' state="hidden"' : '';
    return `<sheet name="${name.replace(/^~/, '')}" sheetId="${index + 1}" r:id="r${index}"${state}/>`;
  });
  return makeOffice({
    'xl/workbook.xml': `<workbook ${S} ${R}><sheets>${list.join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': links(
      'worksheet',
      names.map((_, index) => `worksheets/sheet${index + 1}.xml`),
    ),
    ...Object.fromEntries(
      Object.values(sheets).map((text, index) => [
        `xl/worksheets/sheet${index + 1}.xml`,
        `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row></sheetData></worksheet>`,
      ]),
    ),
  });
}

/** A deck with one text on each slide. */
export function makeDeck(slides: readonly string[], parts: Parts = {}): Buffer {
  const ids = slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="r${index}"/>`);
  return makeOffice({
    'ppt/presentation.xml': `<p:presentation ${P}><p:sldIdLst>${ids.join('')}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': links(
      'slide',
      slides.map((_, index) => `slides/slide${index + 1}.xml`),
    ),
    ...Object.fromEntries(
      slides.map((text, index) => [
        `ppt/slides/slide${index + 1}.xml`,
        `<p:sld ${P}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      ]),
    ),
    ...parts,
  });
}

'use strict';

// Презентация .pptx без установки программ: Office Open XML (ZIP + XML + встроенные изображения).
// Поддерживает темы (nox, navy, light), 8 раскладок (list, agenda, cards, two_column, table, stats, bars, image_split),
// проверку структуры, медиа, безопасности, перекрытий и читаемости (verifyPptxQuality) и HTML-превью слайдов.
const { writeZip, readZip } = require('./zip');

const SLIDE_W = 12192000; // 13,33 дюйма в EMU (914400 на дюйм)
const SLIDE_H = 6858000;
const MARGIN = 640080;
const MAX_BULLETS = 12;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const THEMES = Object.freeze({
  nox: {
    bg: '211c43',
    surface: '302953',
    surfaceAlt: '29234D',
    border: '3C355B',
    fg: 'F2F4F8',
    muted: 'B5AED0',
    accent: 'ABA0EF',
    accent2: '6366F1',
    headerText: '14122B',
  },
  navy: {
    bg: '0B1221',
    surface: '141F36',
    surfaceAlt: '1A2947',
    border: '263A5E',
    fg: 'F1F5F9',
    muted: '94A3B8',
    accent: '4DBCE8',
    accent2: '6366F1',
    headerText: '07111F',
  },
  light: {
    bg: 'F8FAFC',
    surface: 'FFFFFF',
    surfaceAlt: 'EFF4FB',
    border: 'CBD5E1',
    fg: '0F172A',
    muted: '475569',
    accent: '2559E8',
    accent2: '0EA5E9',
    headerText: 'FFFFFF',
  },
});

const VALID_LAYOUTS = new Set(['list', 'agenda', 'cards', 'two_column', 'table', 'stats', 'bars', 'image_split']);

function pickTheme(name) {
  const key = String(name || 'nox').trim().toLowerCase();
  return THEMES[key] || THEMES.nox;
}

const esc = (s) => String(s ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_SLIDE = `${OFFICE_REL}/slide`;
const REL_LAYOUT = `${OFFICE_REL}/slideLayout`;
const REL_MASTER = `${OFFICE_REL}/slideMaster`;
const REL_THEME = `${OFFICE_REL}/theme`;
const REL_IMAGE = `${OFFICE_REL}/image`;

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12 || buf.length > MAX_IMAGE_BYTES) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { ext: 'png', mime: 'image/png' };
  return null;
}

function textBox(id, x, y, cx, cy, paras, anchor = 't') {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Текст ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
    + `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

function bar(id, x, y, cx, cy, color, geometry = 'rect', border = null) {
  const ln = border
    ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:ln>`
    : '<a:ln><a:noFill/></a:ln>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Фигура ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm><a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom>`
    + `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${ln}</p:spPr></p:sp>`;
}

function picXml(id, rId, x, y, cx, cy, name = 'Иллюстрация') {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
    + `<p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`
    + `<p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm>`
    + '<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
}

function run(text, { size, color, bold = false }) {
  return `<a:r><a:rPr lang="ru-RU" sz="${size}" b="${bold ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`
    + `<a:latin typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>${esc(text)}</a:t></a:r>`;
}

const titlePara = (text, size, color, algn = 'l') => `<a:p><a:pPr algn="${algn}"><a:buNone/></a:pPr>${run(text, { size, color, bold: true })}</a:p>`;
const plainPara = (text, size, color, algn = 'l') => `<a:p><a:pPr algn="${algn}"><a:buNone/></a:pPr>${run(text, { size, color })}</a:p>`;

function bulletPara(text, theme, size = 2600, spcBef = 1400) {
  return `<a:p><a:pPr marL="342900" indent="-342900"><a:spcBef><a:spcPts val="${spcBef}"/></a:spcBef>`
    + `<a:buClr><a:srgbClr val="${theme.accent}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="■"/></a:pPr>`
    + `${run(text, { size, color: theme.fg })}</a:p>`;
}

function tableXml(id, x, y, cx, cy, columns, rows, theme) {
  const colCount = columns.length;
  const colW = Math.floor(cx / colCount);
  const rowCount = rows.length + 1;
  const rowH = Math.min(620000, Math.max(340000, Math.floor(cy / rowCount)));
  const totalH = rowH * rowCount;
  const fontSize = rowCount > 7 || colCount > 4 ? 1400 : 1650;

  const cell = (text, { fill, color, bold }) => `<a:tc><a:txBody><a:bodyPr wrap="square" anchor="ctr"/><a:lstStyle/>`
    + `<a:p><a:pPr algn="l"><a:buNone/></a:pPr>${run(text, { size: fontSize, color, bold })}</a:p></a:txBody>`
    + `<a:tcPr marL="114300" marR="114300" marT="68580" marB="68580">`
    + `<a:lnB w="12700"><a:solidFill><a:srgbClr val="${theme.border}"/></a:solidFill></a:lnB>`
    + `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></a:tcPr></a:tc>`;

  const grid = Array.from({ length: colCount }, () => `<a:gridCol w="${colW}"/>`).join('');
  const headRow = `<a:tr h="${rowH}">${columns.map((c) => cell(c, { fill: theme.accent, color: theme.headerText, bold: true })).join('')}</a:tr>`;
  const bodyRows = rows.map((r, ri) => {
    const fill = ri % 2 === 0 ? theme.surface : theme.surfaceAlt;
    const cells = Array.from({ length: colCount }, (_, ci) => cell(r[ci] ?? '', { fill, color: ci === 0 ? theme.fg : theme.muted, bold: ci === 0 })).join('');
    return `<a:tr h="${rowH}">${cells}</a:tr>`;
  }).join('');

  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Таблица ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
    + `<p:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(totalH)}"/></p:xfrm>`
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">'
    + `<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${grid}</a:tblGrid>${headRow}${bodyRows}</a:tbl>`
    + '</a:graphicData></a:graphic></p:graphicFrame>';
}

function slideXml(shapes, bg) {
  return `${XML_HEAD}<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
    + `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>`
    + `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`
    + `${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function coverShapes(title, subtitle, theme) {
  const w = SLIDE_W - MARGIN * 2;
  return bar(2, 0, 0, 182880, SLIDE_H, theme.accent)
    + textBox(3, MARGIN + 182880, 1700000, w - 182880, 1800000, titlePara(title, title.length > 65 ? 4200 : 5400, theme.fg), 'b')
    + bar(4, MARGIN + 182880, 3780000, 1250000, 54864, theme.accent)
    + (subtitle ? textBox(5, MARGIN + 182880, 4100000, w - 182880, 1000000, plainPara(subtitle, 2400, theme.muted)) : '');
}

function adaptiveBulletSize(bullets) {
  const n = bullets.length;
  const maxLen = bullets.reduce((m, b) => Math.max(m, b.length), 0);
  if (n <= 4 && maxLen <= 90) return { size: 2600, spc: 1400 };
  if (n <= 6 && maxLen <= 120) return { size: 2200, spc: 1100 };
  if (n <= 9) return { size: 1900, spc: 800 };
  return { size: 1650, spc: 600 };
}

function contentSlide(slide, page, total, theme, mediaCollector) {
  const w = SLIDE_W - MARGIN * 2;
  const title = slide.title || ' ';
  const bullets = slide.bullets || [];
  const layout = slide.layout || 'list';
  const titleSize = title.length > 60 ? 3200 : 4000;
  const contentTop = 1850000;
  const contentH = SLIDE_H - contentTop - 900000;
  let content = '';
  const slideRels = [];

  if (layout === 'cards' && bullets.length >= 2 && bullets.length <= 4) {
    const gap = 228600;
    const cardWidth = Math.floor((w - gap * (bullets.length - 1)) / bullets.length);
    const titleSz = bullets.length >= 4 ? 1900 : 2200;
    const bodySz = bullets.length >= 4 ? 1550 : 1800;
    content = bullets.map((bullet, i) => {
      const x = MARGIN + i * (cardWidth + gap);
      const [heading, detail] = /^(.*?):\s+(.+)$/.exec(bullet)?.slice(1) || [bullet, ''];
      return bar(10 + i * 3, x, 2000000, cardWidth, 3500000, theme.surface, 'roundRect', theme.border)
        + bar(11 + i * 3, x + 220000, 2260000, 360000, 29000, theme.accent)
        + textBox(12 + i * 3, x + 220000, 2490000, cardWidth - 440000, 2650000,
          titlePara(heading, titleSz, theme.fg) + (detail ? plainPara(detail, bodySz, theme.muted) : ''));
    }).join('');
  } else if (layout === 'agenda' && bullets.length) {
    const sz = bullets.length > 7 ? 1900 : 2300;
    const paragraphs = bullets.map((bullet, i) =>
      `<a:p><a:pPr><a:spcAft><a:spcPts val="700"/></a:spcAft><a:buNone/></a:pPr>${run(String(i + 1).padStart(2, '0') + '   ', { size: sz, color: theme.accent, bold: true })}${run(bullet, { size: sz, color: theme.fg })}</a:p>`);
    content = textBox(4, MARGIN, contentTop, w, contentH, paragraphs.join(''));
  } else if (layout === 'two_column') {
    const gap = 260000;
    const colW = Math.floor((w - gap) / 2);
    const half = Math.ceil(bullets.length / 2);
    const leftBullets = slide.leftBullets?.length ? slide.leftBullets : bullets.slice(0, half);
    const rightBullets = slide.rightBullets?.length ? slide.rightBullets : bullets.slice(half);
    const leftTitle = slide.leftTitle || 'Ключевые аспекты';
    const rightTitle = slide.rightTitle || 'Детали и практика';
    const szL = adaptiveBulletSize(leftBullets);
    const szR = adaptiveBulletSize(rightBullets);
    const colSz = Math.min(szL.size, szR.size, 2000);
    const renderCol = (idx, x, heading, items) =>
      bar(20 + idx * 4, x, contentTop, colW, contentH, theme.surface, 'roundRect', theme.border)
      + bar(21 + idx * 4, x + 200000, contentTop + 210000, 420000, 32000, idx === 0 ? theme.accent : theme.accent2)
      + textBox(22 + idx * 4, x + 200000, contentTop + 310000, colW - 400000, 460000, titlePara(heading, 2100, theme.fg))
      + textBox(23 + idx * 4, x + 200000, contentTop + 820000, colW - 400000, contentH - 980000,
        items.length ? items.map((b) => bulletPara(b, theme, colSz, 700)).join('') : '<a:p/>');
    content = renderCol(0, MARGIN, leftTitle, leftBullets) + renderCol(1, MARGIN + colW + gap, rightTitle, rightBullets);
  } else if (layout === 'table' && Array.isArray(slide.columns) && slide.columns.length >= 2 && Array.isArray(slide.rows) && slide.rows.length >= 1) {
    content = tableXml(30, MARGIN, contentTop, w, contentH, slide.columns, slide.rows, theme);
  } else if (layout === 'stats' && Array.isArray(slide.stats) && slide.stats.length >= 1) {
    const items = slide.stats.slice(0, 4);
    const gap = 220000;
    const cardW = Math.floor((w - gap * (items.length - 1)) / items.length);
    const cardH = 3400000;
    const valSz = items.length >= 4 ? 3200 : 4000;
    content = items.map((st, i) => {
      const x = MARGIN + i * (cardW + gap);
      return bar(40 + i * 4, x, 2050000, cardW, cardH, theme.surface, 'roundRect', theme.border)
        + bar(41 + i * 4, x + 200000, 2280000, 460000, 36000, theme.accent)
        + textBox(42 + i * 4, x + 200000, 2500000, cardW - 400000, 950000, titlePara(st.value, valSz, theme.accent))
        + textBox(43 + i * 4, x + 200000, 3550000, cardW - 400000, 1650000,
          titlePara(st.label, 1900, theme.fg) + (st.note ? plainPara(st.note, 1500, theme.muted) : ''));
    }).join('');
  } else if (layout === 'bars' && Array.isArray(slide.bars) && slide.bars.length >= 1) {
    const items = slide.bars.slice(0, 7);
    const maxVal = Math.max(1, ...items.map((b) => Math.abs(Number(b.value) || 0)));
    const rowStep = Math.min(680000, Math.floor(contentH / items.length));
    const labelW = 2800000;
    const valueW = 1650000;
    const trackX = MARGIN + labelW + 180000;
    const trackW = Math.max(1200000, w - labelW - valueW - 360000);
    const barH = Math.min(280000, Math.floor(rowStep * 0.52));
    content = items.map((item, i) => {
      const y = contentTop + i * rowStep + 60000;
      const ratio = Math.max(0.06, Math.min(1, (Number(item.value) || 0) / maxVal));
      const fillW = Math.round(trackW * ratio);
      const valText = item.unit ? `${item.value} ${item.unit}` : String(item.value);
      return textBox(50 + i * 4, MARGIN, y, labelW, barH + 80000, titlePara(item.label, 1800, theme.fg), 'ctr')
        + bar(51 + i * 4, trackX, y + 40000, trackW, barH, theme.surfaceAlt, 'roundRect')
        + bar(52 + i * 4, trackX, y + 40000, fillW, barH, i === items.length - 1 ? theme.accent : theme.accent2, 'roundRect')
        + textBox(53 + i * 4, trackX + trackW + 160000, y, valueW, barH + 80000, titlePara(valText, 1750, theme.muted, 'r'), 'ctr');
    }).join('');
  } else if (layout === 'image_split' && slide.imageBuffer && mediaCollector) {
    const imgInfo = detectImageType(slide.imageBuffer);
    if (imgInfo) {
      const mediaName = mediaCollector.add(slide.imageBuffer, imgInfo.ext);
      slideRels.push(['rId2', REL_IMAGE, `../media/${mediaName}`]);
      const leftW = Math.floor(w * 0.52);
      const imgX = MARGIN + leftW + 260000;
      const imgW = w - leftW - 260000;
      const imgH = Math.min(3700000, contentH);
      const sz = adaptiveBulletSize(bullets);
      content = textBox(60, MARGIN, contentTop, leftW, contentH,
        bullets.length ? bullets.map((b) => bulletPara(b, theme, Math.min(sz.size, 2100), Math.min(sz.spc, 900))).join('') : '<a:p/>')
        + picXml(61, 'rId2', imgX, contentTop + 80000, imgW, imgH, slide.imageCaption || title);
    }
  }

  if (!content) {
    const sz = adaptiveBulletSize(bullets);
    const body = bullets.length ? bullets.map((b) => bulletPara(b, theme, sz.size, sz.spc)).join('') : '<a:p/>';
    content = textBox(4, MARGIN, contentTop, w, contentH, body);
  }

  const shapes = bar(2, MARGIN, 550000, 640000, 45720, theme.accent)
    + textBox(3, MARGIN, 690000, w, 1050000, titlePara(title, titleSize, theme.fg))
    + content
    + bar(5, MARGIN, 6170000, w, 12000, theme.border)
    + textBox(6, MARGIN, 6300000, w, 320000, titlePara(`${page} / ${total}`, 1300, theme.muted, 'r'));

  return { bg: theme.bg, shapes, rels: slideRels };
}

function normalizeSlides(slides) {
  return (Array.isArray(slides) ? slides : [])
    .map((s) => {
      if (!s || typeof s !== 'object') return { title: '', bullets: [] };
      const title = String(s.title || '').trim();
      const bullets = (Array.isArray(s.bullets) ? s.bullets : []).map((b) => String(b).trim()).filter(Boolean).slice(0, MAX_BULLETS);
      const out = { title, bullets };
      if (VALID_LAYOUTS.has(s.layout)) out.layout = s.layout;
      if (Array.isArray(s.columns) && s.columns.length >= 2) {
        out.columns = s.columns.slice(0, 6).map((c) => String(c).trim()).filter(Boolean);
      }
      if (Array.isArray(s.rows) && s.rows.length >= 1) {
        out.rows = s.rows.slice(0, 10).map((r) => (Array.isArray(r) ? r : [r]).slice(0, 6).map((v) => String(v ?? '').trim()));
      }
      if (Array.isArray(s.stats) && s.stats.length >= 1) {
        out.stats = s.stats.slice(0, 4).filter((x) => x && (x.value !== undefined || x.label)).map((x) => ({
          value: String(x.value ?? '').trim(),
          label: String(x.label ?? '').trim(),
          note: x.note ? String(x.note).trim() : '',
        }));
      }
      if (Array.isArray(s.bars) && s.bars.length >= 1) {
        out.bars = s.bars.slice(0, 7).filter((x) => x && x.label && Number.isFinite(Number(x.value))).map((x) => ({
          label: String(x.label).trim(),
          value: Number(x.value),
          unit: x.unit ? String(x.unit).trim() : '',
        }));
      }
      if (typeof s.leftTitle === 'string' && s.leftTitle.trim()) out.leftTitle = s.leftTitle.trim();
      if (typeof s.rightTitle === 'string' && s.rightTitle.trim()) out.rightTitle = s.rightTitle.trim();
      if (Array.isArray(s.leftBullets)) out.leftBullets = s.leftBullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 8);
      if (Array.isArray(s.rightBullets)) out.rightBullets = s.rightBullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 8);
      if (Buffer.isBuffer(s.imageBuffer) && detectImageType(s.imageBuffer)) out.imageBuffer = s.imageBuffer;
      if (typeof s.imageCaption === 'string' && s.imageCaption.trim()) out.imageCaption = s.imageCaption.trim();
      return out;
    })
    .filter((s) => s.title || s.bullets.length || s.rows?.length || s.stats?.length || s.bars?.length || s.leftBullets?.length || s.imageBuffer);
}

function buildPages({ title, subtitle, slides, theme: themeName = 'nox' } = {}, mediaCollector = null) {
  const theme = pickTheme(themeName);
  const pages = [];
  const cover = String(title || '').trim();
  const body = normalizeSlides(slides);
  const total = body.length + Number(Boolean(cover));
  if (cover) pages.push({ bg: theme.bg, shapes: coverShapes(cover, String(subtitle || '').trim(), theme), rels: [] });
  for (const s of body) {
    pages.push(contentSlide(s, pages.length + 1, total, theme, mediaCollector));
  }
  return pages;
}

function contentTypes(count, mediaExts) {
  const mediaDefaults = [];
  if (mediaExts.has('jpg')) mediaDefaults.push('<Default Extension="jpg" ContentType="image/jpeg"/>');
  if (mediaExts.has('png')) mediaDefaults.push('<Default Extension="png" ContentType="image/png"/>');
  return `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + mediaDefaults.join('')
    + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
    + '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
    + '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
    + '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    + Array.from({ length: count }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')
    + '</Types>';
}

const rels = (items) => `${XML_HEAD}<Relationships xmlns="${REL_NS}">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;

function themeXml(theme) {
  return `${XML_HEAD}<a:theme ${NS} name="Nox"><a:themeElements>`
    + '<a:clrScheme name="Nox"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="0E1116"/></a:dk2><a:lt2><a:srgbClr val="F2F4F8"/></a:lt2>'
    + `<a:accent1><a:srgbClr val="${theme.accent}"/></a:accent1><a:accent2><a:srgbClr val="${theme.accent2}"/></a:accent2><a:accent3><a:srgbClr val="FF3D9A"/></a:accent3><a:accent4><a:srgbClr val="FFB020"/></a:accent4><a:accent5><a:srgbClr val="7C5CFF"/></a:accent5><a:accent6><a:srgbClr val="00C2D1"/></a:accent6>`
    + '<a:hlink><a:srgbClr val="2F6FEB"/></a:hlink><a:folHlink><a:srgbClr val="7C5CFF"/></a:folHlink></a:clrScheme>'
    + '<a:fontScheme name="Nox"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
    + '<a:fmtScheme name="Nox"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
    + '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
    + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
    + '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>'
    + '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';
}

const MASTER = `${XML_HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>`
  + '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
  + '</p:spTree></p:cSld>'
  + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
  + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
  + `<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4000"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2200"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;

const LAYOUT = `${XML_HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Пустой"><p:spTree>`
  + '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
  + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>';

function pptxBuffer({ title, subtitle, slides, theme: themeName = 'nox' } = {}) {
  const theme = pickTheme(themeName);
  const mediaFiles = [];
  const mediaExts = new Set();
  const mediaCollector = {
    add(buf, ext) {
      const name = `image${mediaFiles.length + 1}.${ext}`;
      mediaFiles.push({ name: `ppt/media/${name}`, data: buf });
      mediaExts.add(ext);
      return name;
    },
  };
  const pages = buildPages({ title, subtitle, slides, theme: themeName }, mediaCollector);
  if (!pages.length) throw new Error('нет слайдов: передайте title или slides');
  const n = pages.length;
  const slideIds = pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('');
  const presentation = `${XML_HEAD}<p:presentation ${NS} saveSubsetFonts="1">`
    + '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
    + `<p:sldIdLst>${slideIds}</p:sldIdLst>`
    + `<p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presentationRels = rels([
    ['rId1', REL_MASTER, 'slideMasters/slideMaster1.xml'],
    ['rId2', REL_THEME, 'theme/theme1.xml'],
    ...pages.map((_, i) => [`rId${i + 3}`, REL_SLIDE, `slides/slide${i + 1}.xml`]),
  ]);
  const entries = [
    { name: '[Content_Types].xml', data: contentTypes(n, mediaExts) },
    { name: '_rels/.rels', data: rels([['rId1', `${OFFICE_REL}/officeDocument`, 'ppt/presentation.xml']]) },
    { name: 'ppt/presentation.xml', data: presentation },
    { name: 'ppt/_rels/presentation.xml.rels', data: presentationRels },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: MASTER },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: rels([['rId1', REL_LAYOUT, '../slideLayouts/slideLayout1.xml'], ['rId2', REL_THEME, '../theme/theme1.xml']]) },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: LAYOUT },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels([['rId1', REL_MASTER, '../slideMasters/slideMaster1.xml']]) },
    { name: 'ppt/theme/theme1.xml', data: themeXml(theme) },
    ...mediaFiles,
  ];
  pages.forEach((page, i) => {
    entries.push({ name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(page.shapes, page.bg) });
    entries.push({
      name: `ppt/slides/_rels/slide${i + 1}.xml.rels`,
      data: rels([['rId1', REL_LAYOUT, '../slideLayouts/slideLayout1.xml'], ...(page.rels || [])]),
    });
  });
  return writeZip(entries);
}

// Расширенная проверка презентации: ZIP/OOXML, отсутствие макросов и внешних ссылок, валидность
// встроенных медиа, отсутствие выхода за границы слайда, перекрытий текстовых/графических блоков и переполнения текста.
function verifyPptxQuality(buf, expected) {
  let files;
  try {
    files = readZip(buf);
  } catch (err) {
    return { ok: false, slides: 0, issues: [`не архив: ${err.message}`], mediaCount: 0, checkedShapes: 0, evidence: `не архив: ${err.message}` };
  }
  if (!files.has('ppt/presentation.xml') || !files.has('[Content_Types].xml')) {
    return { ok: false, slides: 0, issues: ['нет частей презентации'], mediaCount: 0, checkedShapes: 0, evidence: 'нет частей презентации' };
  }
  const issues = [];
  for (const name of files.keys()) {
    if (/vbaProject|oleObject/i.test(name)) issues.push(`небезопасная часть: ${name}`);
  }
  const slideNames = [...files.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const count = slideNames.length;
  if (Number.isInteger(expected) && count !== expected) {
    issues.push(`слайдов ${count}, ожидалось ${expected}`);
  }

  let mediaCount = 0;
  let checkedShapes = 0;

  for (let si = 0; si < slideNames.length; si += 1) {
    const slideName = slideNames[si];
    const xml = files.get(slideName).toString('utf8');
    const relName = slideName.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
    const relXml = files.get(relName)?.toString('utf8') || '';
    if (/TargetMode="External"/i.test(relXml) && /image/i.test(relXml)) {
      issues.push(`слайд ${si + 1}: внешняя ссылка на изображение запрещена`);
    }

    // Проверяем r:embed на каждом слайде
    const relMap = new Map();
    for (const m of relXml.matchAll(/<Relationship\s+[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
      relMap.set(m[1], m[2]);
    }
    for (const m of xml.matchAll(/r:embed="([^"]+)"/g)) {
      const target = relMap.get(m[1]);
      const resolved = target ? `ppt/${target.replace(/^\.\.\//, '')}` : '';
      const mediaBuf = resolved ? files.get(resolved) : null;
      if (!mediaBuf || !detectImageType(mediaBuf)) {
        issues.push(`слайд ${si + 1}: отсутствует или повреждено медиа ${m[1]}`);
      } else {
        mediaCount += 1;
      }
    }

    // Собираем ограничивающие прямоугольники контентных блоков (текстовые, таблицы, изображения)
    const boxes = [];
    const extractBox = (chunk, kind) => {
      const off = /<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/.exec(chunk);
      const ext = /<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/.exec(chunk);
      if (!off || !ext) return null;
      const box = { kind, x: Number(off[1]), y: Number(off[2]), cx: Number(ext[1]), cy: Number(ext[2]) };
      checkedShapes += 1;
      if (box.x < 0 || box.y < 0 || box.x + box.cx > SLIDE_W + 1000 || box.y + box.cy > SLIDE_H + 1000) {
        issues.push(`слайд ${si + 1}: блок ${kind} выходит за границы слайда`);
      }
      return box;
    };

    for (const m of xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)) {
      const chunk = m[1];
      if (!chunk.includes('<p:txBody>')) continue; // декоративные фоновые панели/линии
      const box = extractBox(chunk, 'text');
      if (!box) continue;
      boxes.push(box);
      // Оценка переполнения текста (с запасом под normAutofit)
      let estHeight = 0;
      for (const p of chunk.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
        const text = [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => t[1]).join('');
        if (!text.trim()) continue;
        const szMatch = /\bsz="(\d+)"/.exec(p[1]);
        const pt = szMatch ? Number(szMatch[1]) / 100 : 20;
        const charW = pt * 12700 * 0.56;
        const charsPerLine = Math.max(8, Math.floor(box.cx / charW));
        const lines = Math.max(1, Math.ceil(text.length / charsPerLine));
        estHeight += lines * pt * 12700 * 1.38;
      }
      if (estHeight > box.cy * 1.45) {
        issues.push(`слайд ${si + 1}: возможное переполнение текстового блока`);
      }
    }
    for (const m of xml.matchAll(/<p:pic>([\s\S]*?)<\/p:pic>/g)) {
      const box = extractBox(m[1], 'pic');
      if (box) boxes.push(box);
    }
    for (const m of xml.matchAll(/<p:graphicFrame>([\s\S]*?)<\/p:graphicFrame>/g)) {
      const box = extractBox(m[1], 'table');
      if (box) boxes.push(box);
    }

    // Проверка попарного перекрытия контентных блоков
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const ox = Math.min(a.x + a.cx, b.x + b.cx) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.cy, b.y + b.cy) - Math.max(a.y, b.y);
        if (ox > 40000 && oy > 40000) {
          issues.push(`слайд ${si + 1}: перекрытие блоков (${a.kind} и ${b.kind})`);
        }
      }
    }
  }

  const ok = issues.length === 0 && (!Number.isInteger(expected) || count === expected);
  const evidence = ok
    ? `слайдов: ${count}, блоков проверено: ${checkedShapes}${mediaCount ? `, изображений: ${mediaCount}` : ''}, перекрытий нет`
    : issues.join('; ');
  return { ok, slides: count, issues, mediaCount, checkedShapes, evidence };
}

// Обратно совместимая проверка файла.
function pptxCheck(buf, expected) {
  const res = verifyPptxQuality(buf, expected);
  return { ok: res.ok, slides: res.slides, evidence: res.evidence, issues: res.issues };
}

// Генерация точного 16:9 HTML-превью слайдов (1280×720) для визуальной проверки без внешних зависимостей.
function renderPptxPreviewHtml({ title, subtitle, slides, theme: themeName = 'nox' } = {}) {
  const t = pickTheme(themeName);
  const body = normalizeSlides(slides);
  const cover = String(title || '').trim();
  const total = body.length + Number(Boolean(cover));
  const slideCards = [];

  if (cover) {
    slideCards.push(
      `<section class="slide cover"><div class="rail"></div><div class="cover-body">`
      + `<h1>${esc(cover)}</h1><div class="accent-bar"></div>`
      + (subtitle ? `<p class="sub">${esc(subtitle)}</p>` : '')
      + `</div></section>`,
    );
  }
  body.forEach((s, idx) => {
    const page = idx + 1 + Number(Boolean(cover));
    let inner = '';
    if (s.layout === 'cards' && s.bullets.length >= 2) {
      inner = `<div class="cards cols-${Math.min(4, s.bullets.length)}">${s.bullets.slice(0, 4).map((b) => {
        const [h, d] = /^(.*?):\s+(.+)$/.exec(b)?.slice(1) || [b, ''];
        return `<div class="card"><div class="mini-bar"></div><h3>${esc(h)}</h3>${d ? `<p>${esc(d)}</p>` : ''}</div>`;
      }).join('')}</div>`;
    } else if (s.layout === 'stats' && s.stats?.length) {
      inner = `<div class="cards cols-${Math.min(4, s.stats.length)}">${s.stats.slice(0, 4).map((st) =>
        `<div class="card stat"><div class="mini-bar"></div><div class="stat-val">${esc(st.value)}</div><h3>${esc(st.label)}</h3>${st.note ? `<p>${esc(st.note)}</p>` : ''}</div>`,
      ).join('')}</div>`;
    } else if (s.layout === 'table' && s.columns?.length && s.rows?.length) {
      inner = `<table class="tbl"><thead><tr>${s.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>`
        + `<tbody>${s.rows.map((r) => `<tr>${s.columns.map((_, ci) => `<td>${esc(r[ci] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    } else if (s.layout === 'bars' && s.bars?.length) {
      const max = Math.max(1, ...s.bars.map((b) => Math.abs(b.value)));
      inner = `<div class="bars">${s.bars.map((b, bi) => {
        const pct = Math.max(6, Math.round((b.value / max) * 100));
        return `<div class="bar-row"><span class="bar-lbl">${esc(b.label)}</span><div class="bar-track"><div class="bar-fill${bi === s.bars.length - 1 ? ' is-top' : ''}" style="width:${pct}%"></div></div><span class="bar-val">${esc(b.unit ? `${b.value} ${b.unit}` : b.value)}</span></div>`;
      }).join('')}</div>`;
    } else if (s.layout === 'two_column') {
      const half = Math.ceil(s.bullets.length / 2);
      const l = s.leftBullets?.length ? s.leftBullets : s.bullets.slice(0, half);
      const r = s.rightBullets?.length ? s.rightBullets : s.bullets.slice(half);
      inner = `<div class="two-col">`
        + `<div class="card"><div class="mini-bar"></div><h3>${esc(s.leftTitle || 'Ключевые аспекты')}</h3><ul>${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
        + `<div class="card"><div class="mini-bar alt"></div><h3>${esc(s.rightTitle || 'Детали и практика')}</h3><ul>${r.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
        + `</div>`;
    } else if (s.layout === 'image_split' && s.imageBuffer) {
      const info = detectImageType(s.imageBuffer);
      const uri = info ? `data:${info.mime};base64,${s.imageBuffer.toString('base64')}` : '';
      inner = `<div class="img-split"><ul>${s.bullets.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${uri ? `<img src="${uri}" alt="${esc(s.imageCaption || s.title)}"/>` : ''}</div>`;
    } else if (s.layout === 'agenda') {
      inner = `<ol class="agenda">${s.bullets.map((x, i) => `<li><span>${String(i + 1).padStart(2, '0')}</span>${esc(x)}</li>`).join('')}</ol>`;
    } else {
      inner = `<ul class="bullets">${s.bullets.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    }
    slideCards.push(
      `<section class="slide"><div class="accent-bar sm"></div><h2>${esc(s.title)}</h2>`
      + `<div class="content">${inner}</div>`
      + `<footer><span>${page} / ${total}</span></footer></section>`,
    );
  });

  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>
  *{box-sizing:border-box} body{margin:0;background:#0a0a0f;font-family:Arial,sans-serif;display:flex;flex-direction:column;gap:24px;padding:24px;align-items:center}
  .slide{width:1280px;height:720px;background:#${t.bg};color:#${t.fg};position:relative;padding:56px 68px 64px;display:flex;flex-direction:column;overflow:hidden;border-radius:6px;box-shadow:0 12px 36px rgba(0,0,0,.4)}
  .slide.cover{justify-content:center;padding-left:96px} .rail{position:absolute;left:0;top:0;bottom:0;width:20px;background:#${t.accent}}
  .cover h1{font-size:56px;margin:0 0 24px;line-height:1.12} .cover .sub{font-size:26px;color:#${t.muted};margin:24px 0 0}
  .accent-bar{width:130px;height:6px;background:#${t.accent}} .accent-bar.sm{width:68px;height:5px;margin-bottom:14px}
  h2{font-size:40px;margin:0 0 28px;line-height:1.15} .content{flex:1;display:flex;flex-direction:column;justify-content:flex-start}
  .bullets{margin:0;padding-left:28px;font-size:24px;line-height:1.55;display:flex;flex-direction:column;gap:14px} .bullets li::marker{color:#${t.accent}}
  .agenda{list-style:none;margin:0;padding:0;font-size:24px;display:flex;flex-direction:column;gap:16px} .agenda li span{color:#${t.accent};font-weight:700;margin-right:18px}
  .cards{display:grid;gap:22px;height:390px} .cols-2{grid-template-columns:1fr 1fr} .cols-3{grid-template-columns:1fr 1fr 1fr} .cols-4{grid-template-columns:repeat(4,1fr)}
  .two-col{display:grid;grid-template-columns:1fr 1fr;gap:26px;height:430px}
  .card{background:#${t.surface};border:1px solid #${t.border};border-radius:14px;padding:24px;display:flex;flex-direction:column;gap:12px}
  .mini-bar{width:44px;height:4px;background:#${t.accent}} .mini-bar.alt{background:#${t.accent2}}
  .card h3{margin:0;font-size:22px} .card p{margin:0;font-size:18px;color:#${t.muted};line-height:1.45} .card ul{margin:0;padding-left:20px;font-size:18px;line-height:1.5;display:flex;flex-direction:column;gap:8px}
  .stat-val{font-size:40px;font-weight:700;color:#${t.accent}}
  .tbl{width:100%;border-collapse:collapse;font-size:18px} .tbl th{background:#${t.accent};color:#${t.headerText};text-align:left;padding:14px 16px}
  .tbl td{padding:13px 16px;border-bottom:1px solid #${t.border};color:#${t.muted}} .tbl tr:nth-child(odd) td{background:#${t.surface}} .tbl tr:nth-child(even) td{background:#${t.surfaceAlt}} .tbl td:first-child{color:#${t.fg};font-weight:700}
  .bars{display:flex;flex-direction:column;gap:22px;margin-top:12px} .bar-row{display:grid;grid-template-columns:280px 1fr 160px;align-items:center;gap:18px}
  .bar-lbl{font-size:20px;font-weight:700} .bar-track{height:30px;background:#${t.surfaceAlt};border-radius:8px;overflow:hidden}
  .bar-fill{height:100%;background:#${t.accent2};border-radius:8px} .bar-fill.is-top{background:#${t.accent}} .bar-val{text-align:right;font-size:19px;font-weight:700;color:#${t.muted}}
  .img-split{display:grid;grid-template-columns:1.05fr 0.95fr;gap:28px;align-items:center} .img-split ul{margin:0;padding-left:24px;font-size:21px;line-height:1.5;display:flex;flex-direction:column;gap:12px}
  .img-split img{width:100%;max-height:390px;object-fit:cover;border-radius:12px}
  footer{border-top:1px solid #${t.border};padding-top:10px;text-align:right;font-size:14px;color:#${t.muted}}
  </style></head><body>${slideCards.join('')}</body></html>`;
}

module.exports = {
  THEMES,
  pptxBuffer,
  pptxCheck,
  verifyPptxQuality,
  renderPptxPreviewHtml,
  buildPages,
  normalizeSlides,
  detectImageType,
};

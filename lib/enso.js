'use strict';

const RONI_SEASONS = ['DJF','JFM','FMA','MAM','AMJ','MJJ','JJA','JAS','ASO','SON','OND','NDJ'];
const MEI_SEASONS = ['DECJAN','JANFEB','FEBMAR','MARAPR','APRMAY','MAYJUN','JUNJUL','JULAUG','AUGSEP','SEPOCT','OCTNOV','NOVDEC'];
const ONI_SEASONS = RONI_SEASONS;

function isValidIndex(value) {
  return Number.isFinite(value) && value > -90 && value >= -5 && value <= 5;
}

// NOAA CPC RONI file layout: one observation per row: SEAS YEAR ANOM.
function parseRoni(text) {
  if (typeof text !== 'string' || text.length < 20) throw new Error('RONI source returned an empty or unusually short response.');
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 3 || !RONI_SEASONS.includes(p[0]) || !/^\d{4}$/.test(p[1])) continue;
    const value = Number(p[2]);
    if (!isValidIndex(value)) continue;
    rows.push({ year: Number(p[1]), period: p[0], value, index: 'RONI', unit: '°C' });
  }
  if (!rows.length) throw new Error('RONI response contained no valid season/year/anomaly records.');
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.year}-${row.period}`;
    if (seen.has(key)) throw new Error(`RONI response contains duplicate season ${key}.`);
    seen.add(key);
  }
  return rows;
}

// NOAA PSL standard format: first line is firstYear lastYear; each data row
// is YEAR followed by 12 two-month overlapping-season values; -999 is missing.
function parseMeiV2(text) {
  if (typeof text !== 'string' || text.length < 20) throw new Error('MEI v2 source returned an empty or unusually short response.');
  const lines = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const range = lines.find(line => /^\d{4}\s+\d{4}$/.test(line));
  if (!range) throw new Error('MEI v2 header year range was not found.');
  const [firstYear, lastYear] = range.split(/\s+/).map(Number);
  if (lastYear < firstYear || lastYear - firstYear > 200) throw new Error('MEI v2 header year range is invalid.');
  const rows = [];
  for (const line of lines) {
    const p = line.split(/\s+/);
    if (p.length !== 13 || !/^\d{4}$/.test(p[0])) continue;
    const year = Number(p[0]);
    if (year < firstYear || year > lastYear) continue;
    for (let i = 0; i < 12; i++) {
      const value = Number(p[i + 1]);
      if (isValidIndex(value)) rows.push({ year, period: MEI_SEASONS[i], value, index: 'MEI v2', unit: 'standardized index' });
    }
  }
  if (!rows.length) throw new Error('MEI v2 response contained no valid observations.');
  return rows;
}

// NOAA CPC ONI layout: one observation per row: SEAS YR TOTAL ANOM.
// The fourth column (ANOM) is the index; TOTAL is the Niño 3.4 SST.
function parseOni(text) {
  if (typeof text !== 'string' || text.length < 20) throw new Error('ONI source returned an empty or unusually short response.');
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 4 || !RONI_SEASONS.includes(p[0]) || !/^\d{4}$/.test(p[1])) continue;
    const value = Number(p[3]);
    if (isValidIndex(value)) rows.push({ year: Number(p[1]), period: p[0], value, index: 'ONI', unit: '°C' });
  }
  if (!rows.length) throw new Error('ONI response contained no valid season/year/anomaly records.');
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.year}-${row.period}`;
    if (seen.has(key)) throw new Error(`ONI response contains duplicate season ${key}.`);
    seen.add(key);
  }
  return rows;
}

function seasonOrdinal(row) {
  const month = RONI_SEASONS.indexOf(row.period) + 1;
  return row.year * 12 + month;
}

function classifyRoni(rows) {
  if (!Array.isArray(rows) || !rows.length) return { signal: 'ENSO data unavailable', status: 'unavailable', classification: { criteriaMet: false, consecutiveSeasons: 0, thresholdC: 0.5, requiredConsecutiveSeasons: 5 } };

  // Sort defensively so persistence is evaluated chronologically, not by file order.
  const ordered = [...rows].sort((a, b) => seasonOrdinal(a) - seasonOrdinal(b));
  const latest = ordered[ordered.length - 1];
  const direction = latest.value >= 0.5 ? 'warm' : latest.value <= -0.5 ? 'cold' : null;
  let trailingThresholdSeasons = 0;

  // Count only adjacent seasons that continuously meet the latest season's
  // same-sign threshold. A neutral value, opposite sign, missing season or gap breaks the run.
  if (direction) {
    for (let i = ordered.length - 1; i >= 0; i--) {
      const row = ordered[i];
      const qualifies = direction === 'warm' ? row.value >= 0.5 : row.value <= -0.5;
      if (!qualifies) break;
      if (i < ordered.length - 1 && seasonOrdinal(ordered[i + 1]) !== seasonOrdinal(row) + 1) break;
      trailingThresholdSeasons++;
    }
  }

  const criteriaMet = trailingThresholdSeasons >= 5;
  let signal;
  if (direction === 'warm') signal = criteriaMet ? 'Warm RONI threshold persistence met' : 'Warm RONI signal — persistence not yet met';
  else if (direction === 'cold') signal = criteriaMet ? 'Cool RONI threshold persistence met' : 'Cool RONI signal — persistence not yet met';
  else signal = 'Neutral-range RONI';

  return {
    signal,
    status: 'available',
    latest,
    recent: ordered.slice(-12),
    classification: {
      criteriaMet,
      direction,
      consecutiveSeasons: trailingThresholdSeasons,
      thresholdC: 0.5,
      requiredConsecutiveSeasons: 5,
      method: 'Five consecutive chronologically adjacent overlapping 3-month seasons at or beyond the same ±0.5°C threshold; this is an informational index screen, not an official PAGASA advisory.'
    }
  };
}

module.exports = { parseRoni, parseMeiV2, parseOni, classifyRoni };

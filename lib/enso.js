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

// Legacy NOAA CPC ONI table: YEAR followed by 12 overlapping 3-month seasons.
function parseOni(text) {
  if (typeof text !== 'string' || text.length < 20) throw new Error('ONI source returned an empty or unusually short response.');
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 13 || !/^\d{4}$/.test(p[0])) continue;
    for (let i = 0; i < 12; i++) {
      const value = Number(p[i + 1]);
      if (isValidIndex(value)) rows.push({ year: Number(p[0]), period: ONI_SEASONS[i], value, index: 'ONI', unit: '°C' });
    }
  }
  if (!rows.length) throw new Error('ONI response contained no valid observations.');
  return rows;
}

function seasonOrdinal(row) {
  const month = RONI_SEASONS.indexOf(row.period) + 1;
  return row.year * 12 + month;
}

function classifyRoni(rows) {
  if (!rows.length) return { signal: 'ENSO data unavailable', status: 'unavailable', classification: { criteriaMet: false, consecutiveSeasons: 0, thresholdC: 0.5, requiredConsecutiveSeasons: 5 } };
  const latest = rows[rows.length - 1];
  const recent = rows.slice(-5);
  const consecutive = recent.length === 5 && recent.every((row, i) => i === 0 || seasonOrdinal(row) === seasonOrdinal(recent[i - 1]) + 1);
  let trailingConsecutiveSeasons = rows.length ? 1 : 0;
  for (let i = rows.length - 1; i > 0; i--) {
    if (seasonOrdinal(rows[i]) !== seasonOrdinal(rows[i - 1]) + 1) break;
    trailingConsecutiveSeasons++;
  }
  const warm = consecutive && recent.every(row => row.value >= 0.5);
  const cold = consecutive && recent.every(row => row.value <= -0.5);
  let signal;
  if (warm) signal = 'El Niño episode threshold met (RONI)';
  else if (cold) signal = 'La Niña episode threshold met (RONI)';
  else if (latest.value >= 0.5) signal = 'Warm RONI signal';
  else if (latest.value <= -0.5) signal = 'Cool RONI signal';
  else signal = 'Neutral-range RONI';
  return {
    signal,
    status: 'available',
    latest,
    recent: rows.slice(-12),
    classification: {
      criteriaMet: warm || cold,
      consecutiveSeasons: trailingConsecutiveSeasons,
      thresholdC: 0.5,
      requiredConsecutiveSeasons: 5,
      method: 'Five consecutive overlapping 3-month seasons at or beyond ±0.5°C; this is an informational index screen, not an official PAGASA advisory.'
    }
  };
}

module.exports = { parseRoni, parseMeiV2, parseOni, classifyRoni };

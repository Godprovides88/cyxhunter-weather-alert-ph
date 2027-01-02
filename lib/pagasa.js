const PAGE_SOURCES = [
  {
    id: 'pagasa_tropical_cyclone_advisory',
    title: 'PAGASA Tropical Cyclone Advisory',
    url: 'https://www.pagasa.dost.gov.ph/tropical-cyclone-advisory-iframe',
    kind: 'official_advisory'
  },
  {
    id: 'pagasa_severe_weather_bulletin',
    title: 'PAGASA Severe Weather Bulletin',
    url: 'https://bagong.pagasa.dost.gov.ph/tropical-cyclone/severe-weather-bulletin',
    kind: 'official_bulletin'
  },
  {
    id: 'pagasa_tropical_cyclone_bulletin',
    title: 'PAGASA Tropical Cyclone Bulletin',
    url: 'https://bagong.pagasa.dost.gov.ph/tropical-cyclone-bulletin-iframe',
    kind: 'official_bulletin'
  }
];

function decodeEntities(value='') {
  return String(value)
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)));
}

function extractPageText(html='', maxLength=30000) {
  let text = String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/section|\/article|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text).replace(/\r/g, '\n');
  return text.split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .filter(line => !/^(home|about us|contact us|privacy policy|terms of use)$/i.test(line))
    .join('\n').slice(0, Math.max(1000, Number(maxLength)||30000));
}

module.exports = { PAGE_SOURCES, extractPageText };

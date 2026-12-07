// Every number in this file is taken from an official EU source.
// Each constant carries its source so the risk card and the Rovo/MCP tools can cite it.
// If a figure is not yet published, it is `null` and the engine says so instead of guessing.

/** CBAM certificate price, EUR per tCO2e. 2026 = quarterly (weighted average of EU ETS auction clearing prices). */
export const CBAM_CERTIFICATE_PRICES = {
  '2026-Q1': { eur: 75.36, published: '2026-04-07' },
  '2026-Q2': { eur: 75.28, published: '2026-07-06' },
  '2026-Q3': { eur: 82.32, published: '2026-10-05' },
  '2026-Q4': { eur: null, published: null, expected: '2027-01-04' },
};
export const CBAM_PRICE_SOURCE = {
  label: 'European Commission, DG TAXUD - Price of CBAM certificates (Reg. (EU) 2023/956, Implementing Reg. (EU) 2025/2548)',
  url: 'https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/price-cbam-certificates_en',
};

/**
 * Default-value mark-up (Implementing Reg. (EU) 2025/2621 Annex I as replaced by Implementing Reg. (EU) 2026/1740):
 * cement, iron & steel, aluminium, hydrogen: 10 % (2026), 20 % (2027), 30 % (2028 onwards);
 * fertilisers: 1 % (2026 onwards). Electricity defaults are in Annex III and carry no mark-up (not covered here).
 */
export const MARKUP_SOURCE = {
  label: 'Commission Implementing Regulation (EU) 2026/1740, Annex I (replacing Annex I of (EU) 2025/2621)',
  url: 'https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj',
};
export function markupFor(sector, year) {
  if (sector === 'fertilisers') return 0.01;
  if (['cement', 'iron_steel', 'aluminium', 'hydrogen'].includes(sector)) {
    if (year <= 2026) return 0.10;
    if (year === 2027) return 0.20;
    return 0.30;
  }
  return 0;
}

/** CBAM factor (share of free allocation still granted), Directive 2003/87/EC Art. 10a(1a) as amended by Directive (EU) 2023/959. */
export const CBAM_FACTOR = {
  2026: 0.975, 2027: 0.95, 2028: 0.90, 2029: 0.775, 2030: 0.515,
  2031: 0.39, 2032: 0.265, 2033: 0.14,
};
export const CBAM_FACTOR_SOURCE = {
  label: 'Directive (EU) 2023/959, recital 34 / Directive 2003/87/EC Art. 10a(1a)',
  url: 'https://eur-lex.europa.eu/eli/dir/2023/959/oj',
};
export function cbamFactorFor(year) {
  if (year < 2026) return 1;
  if (year >= 2034) return 0;
  return CBAM_FACTOR[year];
}

/**
 * Cross-sectoral correction factor (CSCF) 2026-2030 = 100 % per Commission Implementing Decision (EU) 2026/1862.
 * Checked against the Spanish BOE copy of the OJ text and Commission Guidance No. 4 (14 Aug 2026), Table 2-1 (1,0 for
 * 2026-2034, footnote 10 cites the Decision at data.europa.eu/eli/dec_impl/2026/1862/oj), see README.
 */
export const CSCF = { 2026: 1, 2027: 1, 2028: 1, 2029: 1, 2030: 1 };
export const CSCF_SOURCE = {
  label: 'Commission Implementing Decision (EU) 2026/1862 (CSCF 2026-2030 = 100 %)',
  url: 'http://data.europa.eu/eli/dec_impl/2026/1862/oj',
};

/** Official worked excerpt the engine reproduces exactly (test/official.test.js). */
export const GUIDANCE4_SOURCE = {
  label: 'European Commission, CBAM Guidance No. 4: calculation of the free allocation adjustment (14 Aug 2026), Tables 2-1, 2-3, 2-4',
  url: 'https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-legislation-and-guidance_en',
};
export function cscfFor(year) {
  return CSCF[year] ?? null;
}

/** Free allocation adjustment method: FAA = SEFA x M; with default values SEFA = CBAM factor x CSCF x BM (Column B). */
export const FAA_SOURCE = {
  label: 'Commission Implementing Regulation (EU) 2025/2620, Annex points 2, 4 and 5.3 (Column B default benchmarks)',
  url: 'https://eur-lex.europa.eu/eli/reg_impl/2025/2620/oj',
};

/** Single mass-based de minimis threshold, Regulation (EU) 2025/2083 (CBAM Omnibus). Excludes electricity and hydrogen. */
export const DE_MINIMIS_TONNES = 50;
export const DE_MINIMIS_SOURCE = {
  label: 'Regulation (EU) 2025/2083 amending Reg. (EU) 2023/956 (50 t per importer per year, cumulative)',
  url: 'https://eur-lex.europa.eu/eli/reg/2025/2083/oj',
};

/** Default values dataset. */
export const DEFAULTS_SOURCE = {
  label: 'Implementing Reg. (EU) 2025/2621 Annex I as replaced by Implementing Reg. (EU) 2026/1740 (applies from 1 Jan 2026)',
  url: 'https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj',
};

/** EUDR. */
export const EUDR_DATES = {
  largeMedium: '2026-12-30',
  microSmall: '2027-06-30',
  source: {
    label: 'Regulation (EU) 2025/2650 amending Reg. (EU) 2023/1115 (EUDR); European Commission Access2Markets notice',
    url: 'https://trade.ec.europa.eu/access-to-markets/en/news/delay-until-december-2026-and-other-developments-implementation-eudr-regulation',
  },
};
export const EUDR_SCOPE_SOURCE = {
  label: 'Regulation (EU) 2023/1115, Annex I (relevant commodities and products)',
  url: 'https://eur-lex.europa.eu/eli/reg/2023/1115/oj',
};
export const EUDR_RISK_SOURCE = {
  label: 'Commission Implementing Regulation (EU) 2025/1093 (country benchmarking)',
  url: 'https://eur-lex.europa.eu/eli/reg_impl/2025/1093/oj',
};

export const DISCLAIMER =
  'Indicative estimate from published EU figures. Not legal or customs advice; the binding obligation is set in the CBAM Registry and by your competent authority.';

// A:H/config/facts only. No oracle or official snapshot input.
import { buildConfiguredAh } from './source-engine.mjs';
import { buildCandidatesFromConfiguredBase } from './metrics.mjs';
const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
export function buildLot10Engine(buffer, config, targets, policy = {}) {
  for (const k of ['loadingTargetSeconds','unloadingTargetSeconds','zonageMinutes'])
    if (!Number.isInteger(targets?.[k]) || targets[k] <= 0) throw new Error('Positive active targets required');
  if (policy.manualExcludedTravelCodes !== undefined && (!Array.isArray(policy.manualExcludedTravelCodes)
    || policy.manualExcludedTravelCodes.some(c=>typeof c!=='string'||!c.trim()))) throw new Error('Explicit travel codes required');
  if (policy.manualExcludedTravelCodes && !policy.evidence?.trim()) throw new Error('Exclusion provenance required');
  if (policy.minimumTravelRows !== undefined && (!Number.isInteger(policy.minimumTravelRows)
    || policy.minimumTravelRows < 1 || !policy.evidence?.trim())) throw new Error('Minimum travel population and provenance required');
  const initial = buildConfiguredAh(buffer, config, targets);
  const counts = Map.groupBy(initial.qualified.filter(r => r.travelCode), r => r.travelCode);
  const automatic = policy.minimumTravelRows === undefined ? []
    : [...counts].filter(([, rows]) => rows.length < policy.minimumTravelRows).map(([code]) => code);
  const excluded = [...new Set([...(policy.manualExcludedTravelCodes ?? []), ...automatic,
    ...(targets.globalExcludedTravelCodes ?? [])])];
  const originalExclusions=new Set(targets.globalExcludedTravelCodes??[]);
  const base = excluded.every(code=>originalExclusions.has(code)) ? initial
    : buildConfiguredAh(buffer, config, { ...targets, globalExcludedTravelCodes: excluded });
  const exclusions = new Set(excluded);
  base.qualified = base.qualified.map(r => exclusions.has(r.travelCode)
    ? { ...r, retained: false, reason: 'travel-exclusion' } : r);
  const originallySelected = new Set(base.selected.sourceRows);
  base.selected.sourceRows = base.qualified.filter(r => r.retained && originallySelected.has(r.sourceRow)).map(r => r.sourceRow);
  base.selected.rows = base.selected.sourceRows.length;
  const raw = buildCandidatesFromConfiguredBase(base, config, { ...targets, globalExcludedTravelCodes: excluded });
  const selected = new Set(base.selected.sourceRows);
  const rows = base.qualified.filter(r => selected.has(r.sourceRow));
  const positions = Map.groupBy(rows.filter(r => r.position), r => r.position);
  const legacy = [], cycles = [];
  for (const [position, ops] of positions) {
    const receptions = ops.filter(r => r.operationType === 'DECHG').sort((a,b) => a.serial-b.serial);
    if (!receptions.length) continue;
    const zones = ops.filter(r => r.operationType === 'ZONAGE').sort((a,b) => a.serial-b.serial);
    const first = receptions[0]; const next = zones.find(r => r.serial >= first.serial);
    const codes = [...new Set(receptions.map(r => r.travelCode))];
    legacy.push({ position, firstReception: first.serial, zone: next?.serial ?? null, zoned: Boolean(next),
      ambiguous: position === '0' || codes.length !== 1 || !codes[0] });
    for (let i=0;i<receptions.length;i++) {
      const reception = receptions[i], end = receptions[i+1]?.serial ?? Infinity;
      const zone = zones.find(r => r.serial >= reception.serial && r.serial < end);
      cycles.push({ position, sourceRow: reception.sourceRow, travelCode: reception.travelCode,
        zone: zone?.serial ?? null, ambiguous: receptions.length > 1 || position === '0' || !reception.travelCode });
    }
  }
  const legacyWon = legacy.filter(p => p.zoned).length;
  return { version: 1, raw, rows,
    temperatureObservations: [...Map.groupBy(rows.filter(r=>r.operationType==='CHG'&&r.travelCode),r=>`${Math.floor(r.serial-Number(config.operationalDayStart.slice(0,2))/24-Number(config.operationalDayStart.slice(3))/1440)}\0${r.travelCode}`)].map(([identity,ops])=>({identity,travelCode:ops[0].travelCode,rows:ops.length,entered:ops.filter(r=>r.temperature!==null).length,missing:ops.filter(r=>r.temperature===null).length,attributedCard:null})),
    exclusions: { manual: policy.manualExcludedTravelCodes ?? [], automatic, all: excluded, evidence: policy.evidence ?? null },
    possessionStrategies: {
      historical: { received: legacy.length, zoned: legacyWon, percent: pct(legacyWon, legacy.length), details: legacy,
        note: 'Historical parity does not certify physical-unit identity' },
      operationalDay: raw.possession,
      cycles: { received: cycles.length, zoned: cycles.filter(p => p.zone !== null).length,
        percent: cycles.some(p => p.ambiguous) ? null : pct(cycles.filter(p => p.zone !== null).length, cycles.length), details: cycles },
    } };
}

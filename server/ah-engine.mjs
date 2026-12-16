// Application entry contract for the independent A:H pilot.
import {buildSnapshotFromWorkbook as calculateSnapshot} from './ah/application.mjs';
export {buildCompositionViewFromWorkbook,refreshLocalYellowCards as refreshYellowCards} from './ah/application.mjs';
export {isTimeRangeWithin,KPI_DICTIONARY_VERSION,normalizePerformanceCriteria,normalizeSnapshotContract,normalizeTimeRange} from './match-engine.mjs';

export function buildSnapshotFromWorkbook(...args) {
  const result = calculateSnapshot(...args);
  if (result.ok) {
    // Untrusted source hint, not the authenticated agency. Preserve the HTTP
    // confirmation/provenance contract without affecting any calculation.
    result.snapshot.agency.detectedCode = result.snapshot.validation.agencySegmentHint ?? '';
    // Keep the existing read-through Causerie/exclusion compatibility key.
    // The operational match date and all temporal calculations stay intact.
    const first = result.snapshot.match.firstOperation;
    if (typeof first === 'string') result.snapshot.match.legacyDate = first.slice(0, 10);
  }
  return result;
}

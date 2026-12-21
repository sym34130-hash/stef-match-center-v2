import {readFileSync} from 'node:fs';

export const profiles = JSON.parse(readFileSync(new URL('../../config/operational-profiles.json', import.meta.url)));

// Use the importing agency's reference shift, including when reading a saved match.
export const baseProfileKey = agency => String(agency ?? '').trim().toUpperCase() === '01K'
  ? 'montpellier01k' : 'agen058old';

const epoch = Date.UTC(1899, 11, 30);
export const excelDay = day => new Date(epoch + day * 86400000).toISOString().slice(0, 10);
export const clockMinutes = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));

export function nightServiceDate(snapshot) {
  const profile = profiles[baseProfileKey(snapshot.agency?.code)];
  if (profile.analysisWindow.start < profile.analysisWindow.endExclusive) return null;

  // checkServiceDates allows just one night plus an optional earlier trace.
  // Use the entire import, even when the displayed slice contains only that trace
  // or starts after midnight. The last timestamp is independent of row order.
  let latest = -Infinity;
  for (const {serial} of snapshot.candidate?.qualification ?? []) {
    if (Number.isFinite(serial) && serial > latest) latest = serial;
  }
  if (Number.isFinite(latest)) return excelDay(Math.floor(latest - clockMinutes(profile.operationalDayStart) / 1440));
  const {periodStart, periodEnd, date: matchDate} = snapshot.match;
  return periodStart > periodEnd ? matchDate : null;
}

// Presentation only. The selected period's date still keys briefs, exclusions and saved settings.
export function withServiceDate(snapshot) {
  const serviceDate = nightServiceDate(snapshot);
  if (!serviceDate || serviceDate === snapshot.match.serviceDate) return snapshot;
  return {...snapshot, match: {...snapshot.match, serviceDate}};
}

// A single agency/period-scoped application bundle, never an Excel side channel.
export function validateReferenceData(bundle, agencyCode) {
  if (bundle?.version !== 1 || bundle.agencyCode !== agencyCode || !bundle.actor?.trim()
    || !bundle.evidence?.trim() || !Number.isInteger(bundle.revision) || bundle.revision < 1)
    throw new Error('Versioned reference data provenance/agency required');
  for (const kind of ['assignments', 'destinations', 'attributedCards']) {
    if (!Array.isArray(bundle[kind])) throw new Error('Explicit reference lists required');
    const keys = new Set();
    for (const item of bundle[kind]) {
      if (!item.source?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(item.date ?? '')
        || !Number.isFinite(Date.parse(item.date)) || new Date(item.date).toISOString().slice(0,10) !== item.date)
        throw new Error('Dated facts with source required');
      const identity = kind === 'assignments' ? item.operator : kind === 'destinations' ? item.travelCode : item.id;
      if (!identity?.trim()) throw new Error('Fact identity required');
      const k = `${item.date}\0${identity}`;
      if (keys.has(k)) throw new Error('Duplicate or contradictory fact'); keys.add(k);
      if (kind === 'assignments' && !['Attaquant', 'Milieu', 'Défenseur', 'Polyvalent'].includes(item.role)) throw new Error('Unknown assignment');
      if (kind === 'destinations' && !item.destination?.trim()) throw new Error('Destination text required');
      if (kind === 'attributedCards' && (!item.travelCode?.trim() || !item.operator?.trim() || !item.reason?.trim()))
        throw new Error('Attribution requires travel, operator and qualified reason');
    }
  }
  return bundle;
}
export function lookupFact(bundle, kind, date, identity) {
  const key = kind === 'assignments' ? 'operator' : 'travelCode';
  return bundle[kind].find(f => f.date === date && f[key] === identity) ?? null;
}

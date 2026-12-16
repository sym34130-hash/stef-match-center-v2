// No default credentials or agency catalog are shipped with the pilot.
export function parsePilotAgencies(json) {
  if (!json) throw new Error('STEF_AGENCIES_JSON propre à la V2 est obligatoire.');
  let agencies;
  try { agencies = JSON.parse(json); }
  catch { throw new Error('Configuration des agences V2 : JSON invalide.'); }
  if (!Array.isArray(agencies) || !agencies.length) throw new Error('Liste des agences V2 vide ou invalide.');
  const credentials = new Set();
  for (const agency of agencies) {
    if (!agency || !/^[A-Z0-9]{2,8}$/.test(agency.code ?? '')
      || typeof agency.name !== 'string' || !agency.name.trim()
      || typeof agency.accessCode !== 'string' || !agency.accessCode.trim()
      || typeof agency.canImport !== 'boolean'
      || credentials.has(agency.accessCode)) {
      // Do not echo configuration contents: they contain authentication secrets.
      throw new Error('Configuration des agences V2 invalide ou dupliquée.');
    }
    // An agency may keep separate writer/read-only credentials, as in V1.
    credentials.add(agency.accessCode);
  }
  return agencies;
}

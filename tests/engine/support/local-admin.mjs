import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildConfiguredAh, validateBusinessConfig } from "../../../server/ah/source-engine.mjs";

const STATUSES = new Set(["draft", "under-review", "validated-local", "rejected"]);
const isoDay = input => /^\d{4}-\d{2}-\d{2}$/.test(input ?? "")
  && Number.isFinite(Date.parse(`${input}T00:00:00Z`))
  && new Date(`${input}T00:00:00Z`).toISOString().slice(0, 10) === input;
const key = config => `${config.agencyCode}--${config.configurationId}--${config.revision}.json`;
const samePeriod = (a, b) => a.agencyCode === b.agencyCode
  && a.effectiveFrom <= b.effectiveTo && b.effectiveFrom <= a.effectiveTo;

export function validateLocalConfig(config) {
  validateBusinessConfig(config);
  if (!STATUSES.has(config.approval.status)) throw new Error("Statut local invalide");
  if (!isoDay(config.effectiveFrom) || !isoDay(config.effectiveTo)
    || config.effectiveFrom > config.effectiveTo) throw new Error("Période d'effet invalide");
  if (config.referenceDate < config.effectiveFrom || config.referenceDate > config.effectiveTo)
    throw new Error("Date de référence hors période d'effet");
  if (!config.createdAt || !Number.isFinite(Date.parse(config.createdAt)) || !config.createdBy?.trim()
    || !config.justification?.trim()) throw new Error("Traçabilité obligatoire");
  if (!config.leagueRulesReference?.trim()) throw new Error("Référence des ligues existantes obligatoire");
  if (config.exclusionsConfirmed !== true || !Array.isArray(config.globalExcludedTravelCodes)
    || !Array.isArray(config.loadingExcludedTravelCodes)) throw new Error("Exclusions à confirmer explicitement");
  for (const list of [config.globalExcludedTravelCodes, config.loadingExcludedTravelCodes])
    if (list.some(code => typeof code !== "string" || !code.trim())) throw new Error("Code exclu invalide");
  if (!Number.isInteger(config.loadingTargetSeconds) || config.loadingTargetSeconds <= 0)
    throw new Error("Objectif de chargement actif obligatoire");
  return config;
}

export class LocalAdmin {
  constructor(directory) {
    if (!path.isAbsolute(directory)) throw new Error("Répertoire local absolu requis");
    if (!path.resolve(directory).startsWith(`${path.resolve(os.tmpdir())}${path.sep}`))
      throw new Error("Administration limitée au répertoire temporaire local dédié");
    this.directory = directory;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  list() {
    return fs.readdirSync(this.directory).filter(name => /^[A-Z0-9]{2,8}--[a-z0-9-]{4,80}--\d+\.json$/.test(name))
      .map(name => validateLocalConfig(JSON.parse(fs.readFileSync(path.join(this.directory, name), "utf8"))));
  }
  get(id, revision) {
    const found = this.list().find(item => item.configurationId === id && item.revision === revision);
    if (!found) throw new Error("Configuration locale introuvable");
    return found;
  }
  save(config, { imported = false } = {}) {
    validateLocalConfig(config);
    const current = this.list();
    if (current.some(item => item.configurationId === config.configurationId && item.revision === config.revision))
      throw new Error("Révision immuable : créer une nouvelle révision");
    const previous = current.filter(item => item.configurationId === config.configurationId)
      .sort((a, b) => b.revision - a.revision)[0];
    if (previous && (config.revision !== previous.revision + 1 || config.agencyCode !== previous.agencyCode))
      throw new Error("Révision suivante ou agence incohérente");
    if (!previous && config.revision !== 1 && !imported) throw new Error("Première révision attendue");
    if (current.some(item => item.configurationId !== config.configurationId
      && item.approval.status === "validated-local" && config.approval.status === "validated-local"
      && samePeriod(item, config))) throw new Error("Périodes validées chevauchantes");
    const destination = path.join(this.directory, key(config));
    fs.writeFileSync(destination, JSON.stringify(config, null, 2), { flag: "wx", mode: 0o600 });
    return destination;
  }
  revise(id, revision, changes, actor) {
    const previous = this.get(id, revision);
    if (Object.hasOwn(changes, "configurationId") || Object.hasOwn(changes, "agencyCode")
      || Object.hasOwn(changes, "revision") || Object.hasOwn(changes, "contractVersion"))
      throw new Error("Identité et version du contrat immuables");
    const next = { ...previous, ...changes, revision: revision + 1, createdAt: new Date().toISOString(),
      createdBy: actor, approval: { status: "draft" } };
    this.save(next);
    return next;
  }
  transition(id, revision, status, actor, justification) {
    if (!STATUSES.has(status) || status === "draft") throw new Error("Transition de statut invalide");
    const previous = this.get(id, revision);
    const next = { ...previous, revision: revision + 1, createdAt: new Date().toISOString(),
      createdBy: actor, justification, approval: { status } };
    this.save(next);
    return next;
  }
  preview(config, workbook) {
    validateLocalConfig(config);
    if (config.approval.status === "rejected") throw new Error("Configuration rejetée");
    const result = buildConfiguredAh(workbook, config, {
      loadingTargetSeconds: config.loadingTargetSeconds,
      globalExcludedTravelCodes: config.globalExcludedTravelCodes,
      loadingExcludedTravelCodes: config.loadingExcludedTravelCodes,
    });
    const [startHour, startMinute] = config.operationalDayStart.split(":").map(Number);
    const dayStart = (startHour * 60 + startMinute) / 1440;
    const outside = result.qualified.filter(row => {
      const day = new Date(Date.UTC(1899, 11, 30) + Math.floor(row.serial - dayStart) * 86400000)
        .toISOString().slice(0, 10);
      return day < config.effectiveFrom || day > config.effectiveTo;
    });
    if (outside.length) throw new Error(`${outside.length} lignes hors période d'effet configurée`);
    return { status: "experimental-only", configurationId: config.configurationId, revision: config.revision,
      selected: result.selected, loading: result.loading, invalid: result.invalid,
      unknowns: result.unknowns, warnings: result.warnings, official: result.official };
  }
  compare(config, workbook, reference) {
    if (!reference?.provenance?.trim() || !Array.isArray(reference.lines)
      || !Array.isArray(reference.travels)) throw new Error("Référence historique traçable requise");
    const preview = this.preview(config, workbook);
    const result = buildConfiguredAh(workbook, config, {
      loadingTargetSeconds: config.loadingTargetSeconds,
      globalExcludedTravelCodes: config.globalExcludedTravelCodes,
      loadingExcludedTravelCodes: config.loadingExcludedTravelCodes,
    });
    const lines = new Map(result.qualified.map(row => [row.sourceRow, row]));
    const travels = new Map(result.loading.travels.map(row => [`${row.operationalDate}:${row.travelCode}`, row]));
    const lineDifferences = reference.lines.flatMap(item => {
      const actual = lines.get(item.sourceRow);
      return actual?.retained === item.retained && actual?.reason === (item.reason ?? null) ? []
        : [{ sourceRow: item.sourceRow, expected: item, actual: actual
          ? { retained: actual.retained, reason: actual.reason } : null }];
    });
    const travelDifferences = reference.travels.flatMap(item => {
      const actual = travels.get(`${item.operationalDate}:${item.travelCode}`);
      return actual && actual.positionRows === item.positionRows
        && Math.abs(actual.first - item.first) < 1e-6 && Math.abs(actual.last - item.last) < 1e-6
        && actual.eligible === item.eligible && actual.withinTarget === item.withinTarget ? []
        : [{ travelCode: item.travelCode, expected: item, actual }];
    });
    return { status: "comparison-only", provenance: reference.provenance,
      preview, comparedLines: reference.lines.length, lineDifferences,
      comparedTravels: reference.travels.length, travelDifferences };
  }
  export(id, revision, output) {
    if (!path.isAbsolute(output)) throw new Error("Export local absolu requis");
    fs.writeFileSync(output, JSON.stringify(this.get(id, revision), null, 2), { flag: "wx", mode: 0o600 });
  }
  import(source) {
    const config = JSON.parse(fs.readFileSync(source, "utf8"));
    return this.save(config, { imported: true });
  }
}

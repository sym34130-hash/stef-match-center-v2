import test from "node:test";
import assert from "node:assert/strict";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { matchExportLeague, matchExportModel, MatchExportError } from "../server/match-export-model.mjs";
import { renderMatchPdf } from "../server/match-export-pdf.mjs";
import { evaluateScoreRules, SCORE_KPI_CATALOG } from "../server/score-rules.mjs";
import { normalizePdfProfile, effectivePdfProfile, PDF_CHART_IDS } from "../server/match-pdf-profile.mjs";

const config = [{ id: "argent", zonageMinutes: 30, loadingSeconds: 165, unloadingSeconds: 60, scoreTargetPercent: 50 },
  { id: "or", zonageMinutes: 25, loadingSeconds: 150, unloadingSeconds: 55, scoreTargetPercent: 60 }];
const league = matchExportLeague("argent", config);
const importedAt = "2026-11-10T10:00:00.000Z";
const date = "2026-11-10";
const agency = code => ({ code, name: "AGENCE-" + code });
const makeSnapshot = code => ({
  agency: { code, detectedCode: code, name: "AGENCE-" + code },
  importedAt, sourceName: "TEST-" + code + ".xlsx",
  performanceCriteria: { ...league.criteria },
  match: { date, timeRangeLabel: "13:00 - 22:30", status: "MAITRISE", score: 2 },
  operationalScore: {
    status: "available", goalsFor: 3, goalsAgainst: 1, indicators: {
      passRate: 65, loadingPercent: 88, unloadingPercent: 80, possessionPercent: 49,
    },
  },
  summary: {
    positions: 150, operations: 200, players: 15, travels: 20, duelWon: 32, duelTotal: 40,
  },
  highlights: { manOfTheMatch: { name: "OPERATEUR-" + code, role: "CHG", value: 20, valueLabel: "points" } },
  yellowCards: [{ playerName: "OPERATEUR-" + code, reason: "Temperature", travelCode: "VOYAGE-" + code, time: "15:30" }],
  dailyIndicators: { agencyCode: code, punctuality: { arrivalPunctuality: 96 } },
  hourlyPerformance: [{ label: "13h", rate: 70 }, { label: "14h", rate: 75 }],
  loadingQuality: { targetedPercent: 88, offTargetPercent: 12 },
  unloadingDuelQuality: { wonPercent: 75, lostPercent: 25 },
  unloadingQuality: { targetedPercent: 80, offTargetPercent: 20 },
});
const build = (code, overrides = {}) => matchExportModel({
  agency: agency(code),
  snapshot: { ...makeSnapshot(code), ...(overrides.snapshot ?? {}) },
  league: overrides.league ?? league,
  pdfProfile: overrides.pdfProfile ?? null,
  causerie: overrides.causerie ?? {
    team: "Equipe-" + code, manager: "Manager-" + code,
    visibleIndicators: ["performance", "injuries", "accident-free-days", "arrival"],
    visibleIndicatorsVersion: 3,
    attack: ["Priorite-" + code], midfield: [], defense: [],
  },
  safety: { lastAccidentDate: "2026-11-01", counter: { days: 9 } },
  expectedMatchDate: overrides.expectedMatchDate ?? date,
  expectedImportedAt: overrides.expectedImportedAt ?? importedAt,
  manualInjuries: overrides.manualInjuries ?? 2,
});
function rejected(callback, status) {
  assert.throws(callback, e => e instanceof MatchExportError && e.status === status);
}

test("PDF MATCH: both headers show the service date without moving the daily brief", async () => {
  const match = { ...makeSnapshot("01K").match, serviceDate: "2026-11-09", timeRangeLabel: "00:00 - 06:30" };
  const model = build("01K", { snapshot: { match },
    pdfProfile: { dailyBrief: { matchDate: date, priorities: "PRIORITE SYNTHETIQUE" } } });
  const {text} = await pdfParse(renderMatchPdf(model));
  assert.equal(text.split("2026-11-09 / 00:00 - 06:30").length - 1, 2);
  assert.equal(model.match.date, date);
  assert.equal(model.pdfProfile.dailyBrief.matchDate, date);
  assert.match(text, /PRIORITE SYNTHETIQUE/);
});

test("PDF V5: the two-page immersive football identity retains live business data", async () => {
  const model = build("058", { pdfProfile: {
    indicatorIds: ["positions", "arrival", "injuries", "performance"],
    chartId: "operational-diagnostic",
  } });
  const buffer = renderMatchPdf(model);
  const parsed = await pdfParse(buffer);
  assert.equal(parsed.numpages, 2, "the immersive artwork must not add pages");
  for (const marker of [
    "FIN DU MATCH", "SUR LE TERRAIN", "BALLON DE MATCH",
    "RÉSULTAT FINAL", "BUTS MARQUÉS", "BUTS ENCAISSÉS",
    "LE PLAN DE JEU",
    "SÉCURITÉ / VIGILANCE", "SERVICE CLIENT", "DÉCISIONS / ARBITRAGES",
  ]) assert.ok(parsed.text.includes(marker), "Missing immersive or operational label: " + marker);
  assert.match(parsed.text, /Sources : Excel \[058\]/);
  assert.doesNotMatch(parsed.text, /LECTURE TACTIQUE DU MATCH|STAFF/,
    "The decorative football board must no longer displace the brief");
  const raw=buffer.toString("latin1");
  for(const val of [65,88,80,49]){
    const whiteMetric=new RegExp("1\\.000 1\\.000 1\\.000 rg BT /F2 23 Tf[^\\n]*\\("+val+" %\\) Tj ET");
    assert.match(raw,whiteMetric,"Official KPI "+val+"% must remain white, never red");
  }
  assert.match(parsed.text, /3/); // scored goals from source snapshot, not artwork
  assert.ok(buffer.length < 3_000_000, "Three embedded pencil JPEGs must remain lightweight");
});


test("PDF V7: website-faithful hourly curve, exact volumes, gaps and inconsistent ratios", async () => {
  const selected=[
    {label:"13h",hour:13,won:3,total:5,rate:60},
    {label:"15h",hour:15,won:1,total:5,rate:20},
    {label:"16h",hour:16,won:4,total:4,rate:100},
  ];
  const model=build("058",{snapshot:{hourlyPerformance:selected},
    pdfProfile:{indicatorIds:["positions","arrival","injuries","performance"],
      chartId:"passes-hourly"}});
  const rendered=renderMatchPdf(model);
  const pdf=await pdfParse(rendered);
  assert.equal(pdf.numpages,2);
  // The PDF must carry the same continuous and dashed line primitives as the
  // website; the older discrete-bar renderer must not return.
  const graphics=rendered.toString("latin1");
  assert.match(graphics,/\[3 3\] 0 d/,"gaps must be dashed");
  assert.match(graphics,/\/ChartFill gs/,"consecutive runs must have a softly filled area");
  assert.match(graphics,/\/WarmBeam gs/,"stadium light beams must be warm/translucent");
  assert.equal((graphics.match(/\/Subtype \/Image/g)??[]).length,3,
    "Exactly three original graphite action illustrations are embedded");
  assert.match(graphics,/\/Filter \/DCTDecode/,
    "Illustrations are light JPEGs; no network request is needed");
  assert.ok(pdf.text.includes("DÉCHARGEMENTS DANS LE DÉLAI"),
    "The printed title must match the actual chart shown on the website");
  // Granular operation counts remain in the website; the printed A4 preserves
  // source rates and aggregate numerator/denominator without label collisions.
  assert.doesNotMatch(pdf.text,/3\/5|1\/5|4\/4/,
    "Per-hour N/D values must not clutter the paper chart");
  assert.match(pdf.text,/Total volumes : 8\/14/,
    "The exact weighted source volume must remain auditable");
  for(const marker of ["13h","15h","16h","60 %","20 %","100 %",
    "Total volumes : 8/14","Sans données : 1","Détail horaire sur le site"]){
    assert.ok(pdf.text.includes(marker),"Hourly observed value missing: "+marker);
  }
  const invalid=build("058",{snapshot:{hourlyPerformance:[
    {label:"13h",hour:13,won:3,total:5,rate:71},
  ]},pdfProfile:{indicatorIds:["positions","arrival","injuries","performance"],
    chartId:"passes-hourly"}});
  rejected(()=>renderMatchPdf(invalid),409);
});

test("PDF V10: 88.9% point and label align at their exact linear position below 90% and 100%", async () => {
  const model=build("058",{snapshot:{hourlyPerformance:[
    { label:"13h", hour:13, won:8, total:9, rate:88.9 },
    { label:"14h", hour:14, won:9, total:9, rate:100 },
  ]},pdfProfile:{ indicatorIds:["positions","arrival","injuries","performance"],
    chartId:"passes-hourly" }});
  const rendered=renderMatchPdf(model);
  const content=rendered.toString("latin1");
  const percentLabelY=(label)=>{
    const match=content.match(new RegExp(
      "1 0 0 1 [0-9]+\\.[0-9]+ ([0-9]+\\.[0-9]+) Tm \\("+label+"\\) Tj ET"));
    assert.ok(match, "missing graph percentage label "+label);
    return Number(match[1]);
  };
  const measured88=70+88.9/100*74;
  const measured100=70+74;
  const printed88=percentLabelY("88,9 %");
  const printed100=percentLabelY("100 %");
  assert.ok(Math.abs(printed88-(measured88-2.6))<0.035,
    "88.9% label must share the point's Y coordinate, not be lifted toward 100%");
  assert.ok(Math.abs(printed100-(measured100-2.6))<0.035);
  assert.ok(printed88<printed100 && printed88>70+0.8*74,
    "True 88.9% point must sit between the 80% and 100% guides");
  assert.ok(content.includes("42.00 134.40 Tm (90%) Tj ET"),
    "90% is a regular linear tick in the complete 0–100% scale");
  const parsed=await pdfParse(rendered);
  assert.equal(parsed.numpages,2);
  assert.match(parsed.text, /88,9 %/);
  assert.match(parsed.text, /100 %/);
});

test("Lot E: valid league is selected with agency-specific stored criteria", () => {
  assert.equal(league.label, "LIGUE 1");
  assert.equal(matchExportLeague("or", config).criteria.scoreTargetPercent, 60);
  rejected(() => matchExportLeague("or", [{ id: "argent", ...config[0] }]), 409);
  rejected(() => matchExportLeague("foreign", config), 400);
});

test("Lot E V8: foreign source origins are permitted, but another workspace snapshot is denied", async () => {
  rejected(() => matchExportModel({
    agency: agency("058"), snapshot: makeSnapshot("059"), league,
    expectedMatchDate: date, expectedImportedAt: importedAt,
  }), 409);
  const model = build("058", { snapshot: {
    agency: { code: "058", detectedCode: "059" },
    dailyIndicators: {
      agencyCode: "0059", referenceDate: "11 septembre 2026",
      expedition: { tonnage: 478 }, distribution: { tonnage: 255 }, total: { tonnage: 734 },
      punctuality: { destinationPunctuality: 62 },
    },
  }, causerie: {
    team: "EQUIPE-058", manager: "RESP-058",
    visibleIndicators: ["tonnage-distribution", "tonnage-expedition", "positions", "destination"],
    visibleIndicatorsVersion: 3,
    attack: ["Brief opérationnel présent"], midfield: [], defense: [],
  }, pdfProfile: { indicatorIds: ["tonnage-distribution", "tonnage-expedition", "positions", "destination"], chartId: "centers" } });
  assert.equal(model.agency.code, "058");
  assert.equal(model.sourceAgency.excel, "059");
  assert.equal(model.sourceAgency.pdf106j, "0059");
  const pdf = await pdfParse(renderMatchPdf(model));
  assert.equal(pdf.numpages, 2);
  assert.match(pdf.text, /AGENCE-058/);
  assert.match(pdf.text, /Sources : Excel \[059\] \/ 106J \[0059\]/);
  assert.match(pdf.text, /478 t/);
  assert.doesNotMatch(pdf.text, /AGENCE-059/);
});

test("Lot E: reject stale match, stale import, nonmatching league KPI and invalid manual KPI", () => {
  rejected(() => build("058", { expectedMatchDate: "2026-11-09" }), 409);
  rejected(() => build("058", { expectedImportedAt: "2026-11-08T00:00:00Z" }), 409);
  rejected(() => build("058", { snapshot: { performanceCriteria: { ...league.criteria, loadingSeconds: 200 } } }), 409);
  rejected(() => build("058", { manualInjuries: 150 }), 400);
});

test("Lot E: different agencies and league thresholds cannot be mixed", async () => {
  const differentLeague = matchExportLeague("or", config);
  const model = build("059", {
    league: differentLeague,
    snapshot: { performanceCriteria: differentLeague.criteria },
  });
  const pdf = await pdfParse(renderMatchPdf(model));
  assert.match(pdf.text, /AGENCE-059/);
  assert.match(pdf.text, /LDC/);
  assert.match(pdf.text, /CHG <= 150 s\/poz/);
  assert.doesNotMatch(pdf.text, /CHG <= 165 s\/poz|AGENCE-058/);
  assert.doesNotMatch(pdf.text, /Tonnage distribution/);
});

test("Lot E: direct PDF is valid, includes selected league/KPIs/brief and isolates agencies", async () => {
  const model058 = build("058");
  const model059 = build("059");
  assert.deepEqual(model058.visibleIndicators, ["performance", "injuries", "accident-free-days", "arrival"]);
  assert.equal(model058.criteria.loadingSeconds, 165);
  const pdf058 = renderMatchPdf(model058);
  const pdf059 = renderMatchPdf(model059);
  assert.equal(pdf058.subarray(0, 8).toString("latin1"), "%PDF-1.4");
  const parsed058 = await pdfParse(pdf058);
  const parsed059 = await pdfParse(pdf059);
  assert.equal(parsed058.numpages, 2, "The complete printable briefing must be exactly two pages");
  assert.equal(parsed059.numpages, 2);
  assert.match(parsed058.text, /AGENCE-058/);
  assert.match(parsed058.text, /LIGUE 1/);
  assert.match(parsed058.text, /Equipe-058/);
  assert.match(parsed058.text, /TIRS CADRÉS/);
  assert.doesNotMatch(parsed058.text, /AGENCE-059|Equipe-059/);
  assert.match(parsed059.text, /AGENCE-059/);
  assert.doesNotMatch(parsed059.text, /AGENCE-058/);
  assert.ok(!pdf058.equals(pdf059), "PDFs of different agencies must be distinct");
});

test("Lot E V3: agency profile supports 4 to 6 known KPI and a chart", () => {
  const profile = normalizePdfProfile({
    indicatorIds: ["positions", "arrival", "temperature", "performance"],
    chartId: "centers",
    dailyBrief: { matchDate: date, priorities: "Sécuriser les départs" },
  }, { strict: true });
  assert.equal(profile.indicatorIds.length, 4);
  assert.equal(profile.dailyBrief.priorities, "Sécuriser les départs");
  assert.throws(() => normalizePdfProfile({
    indicatorIds: ["positions", "arrival", "temperature", "performance", "injuries", "departure", "destination"],
  }, { strict: true }), /6 KPI/);
  assert.equal(normalizePdfProfile({ indicatorIds: ["positions", "arrival", "temperature", "performance", "injuries", "departure"] }, { strict: true }).indicatorIds.length, 6);
  assert.throws(() => normalizePdfProfile({ chartId: "unknown" }), /inconnu/);
  const active = effectivePdfProfile(profile, ["positions", "performance"], date);
  assert.deepEqual(active.indicatorIds, ["positions", "performance"]);
  assert.equal(effectivePdfProfile(profile, ["positions"], "2026-11-11").dailyBrief.priorities, "");
});

test("Lot E V3: all 5 chart choices are supported without generating extra pages", async () => {
  for (const chartId of PDF_CHART_IDS) {
    const model = build("058", {
      pdfProfile: { indicatorIds: ["positions"], chartId },
    });
    const pdf = await pdfParse(renderMatchPdf(model));
    assert.equal(pdf.numpages, 2, chartId);
    assert.match(pdf.text, /JOURS SANS A.T/i, "V8: a hidden 'positions' KPI is not automatically re-enabled");
    assert.doesNotMatch(pdf.text, /TONNAGE DISTRIBUTION/i);
  }
});

test("Lot E V2: an excessive brief must fail instead of silently spilling or being truncated", () => {
  const model = build("058", { causerie: {
    visibleIndicators: ["positions"], visibleIndicatorsVersion: 2,
    attack: ["Surcharge opérationnelle ".repeat(180)], midfield: [], defense: [],
  } });
  rejected(() => renderMatchPdf(model), 422);
  model.pdfProfile = {
    indicatorIds: ["positions"], chartId: "loading",
    dailyBrief: { matchDate: date, attack: "Vérifier les quais avant le départ." },
  };
  assert.equal((renderMatchPdf(model).toString("latin1").match(/\/Type \/Page \/Parent/g) ?? []).length, 2);
});

test("PDF V11: all eleven Y-axis graduations are equally spaced from 0 to 100 percent", async () => {
  const model=build("058",{pdfProfile:{ indicatorIds:["positions","arrival","injuries","performance"],
    chartId:"passes-hourly"}});
  const graphics=renderMatchPdf(model).toString("latin1");
  for(let value=0;value<=100;value+=10){
    const y=(70+value/100*74-2.2).toFixed(2);
    assert.ok(graphics.includes("42.00 "+y+" Tm ("+value+"%) Tj ET"),
      "Expected evenly spaced "+value+"% graduation at "+y);
  }
});
test("PDF V11: five match-in-figures cells remain the same width in both rows", async () => {
  const ids=["performance","injuries","accident-free-days","positions","arrival"];
  const model=build("058",{causerie:{visibleIndicators:ids,visibleIndicatorsVersion:2,
    attack:["Message service client"],midfield:[],defense:[]},
    pdfProfile:{indicatorIds:ids,chartId:"passes-hourly"}});
  const pdf=renderMatchPdf(model);
  const graphics=pdf.toString("latin1");
  const parsed=await pdfParse(pdf);
  assert.equal(parsed.numpages,2);
  // 3 columns: top separators at x=290.33 and 551.67.
  // Bottom pair uses the same 261.33pt width, centered around x=421.
  // Both bands have exactly 34.5pt height.
  for(const expected of ["290.33","551.67"]){
    assert.ok(graphics.includes(expected+" 225.50 m "+expected+" 254.00 l"),
      "Top cards must use uniform three-column geometry at "+expected);
  }
  assert.ok(graphics.includes("421.00 191.00 m 421.00 219.50 l"),
    "Bottom pair must be centered with unchanged 261.33pt cell widths");
  assert.ok(graphics.includes("48.00 222.50 m 794.00 222.50 l"),
    "Equal-height row divider must sit halfway between 257pt and 188pt");
});
test("Lot E V3: 4, 5 or 6 complementary KPIs do not overlap the chart or create a third page", async () => {
  const ids = ["performance", "injuries", "accident-free-days", "positions", "arrival", "departure"];
  for (const count of [4, 5, 6]) {
    const selected = ids.slice(0, count);
    const model = build("058", {
      causerie: { visibleIndicators: ids, visibleIndicatorsVersion: 2, attack: ["Message service client"], midfield: ["Départs prioritaires"], defense: ["Vigilance SST"] },
      pdfProfile: { indicatorIds: selected, chartId: "passes-hourly" },
    });
    const parsed = await pdfParse(renderMatchPdf(model));
    assert.equal(parsed.numpages, 2, count + " KPI");
    assert.match(parsed.text, /SERVICE CLIENT/i);
    assert.match(parsed.text, /EXPÉDITION \/ RAMASSE & EMBALLAGE/i);
    assert.match(parsed.text, /SST/);
    assert.match(parsed.text, /Message service client/);
    assert.match(parsed.text, /Vigilance SST/);
    if (count === 6) assert.match(parsed.text, /PONCTUALIT[ÉE] D[ÉE]PART/);
    if (count === 4) assert.doesNotMatch(parsed.text, /PONCTUALIT[ÉE] D[ÉE]PART/);
  }
});


test("Lot E V4: first export fills four visible KPIs without re-enabling hidden cards", async () => {
  const visible = ["departure", "temperature", "tonnage-expedition", "destination", "positions", "arrival"];
  const first = effectivePdfProfile(null, visible, date);
  assert.equal(first.indicatorIds.length, 4);
  assert.deepEqual(first.indicatorIds, ["positions", "arrival", "departure", "temperature"]);
  assert.ok(first.indicatorIds.every(id => visible.includes(id)));
  const sparse = effectivePdfProfile({ indicatorIds: ["positions"], chartId: "centers" }, visible, date);
  assert.deepEqual(sparse.indicatorIds, ["positions", "departure", "temperature", "tonnage-expedition"]);
  const few = effectivePdfProfile(null, ["temperature", "positions"], date);
  assert.deepEqual(few.indicatorIds, ["positions", "temperature"]);
  const snapshot = { ...makeSnapshot("058") };
  const model = matchExportModel({
    agency: agency("058"), snapshot, league, expectedMatchDate: date, expectedImportedAt: importedAt,
    causerie: { visibleIndicators: visible, visibleIndicatorsVersion: 2, attack: [], midfield: [], defense: [] },
  });
  const pdf = await pdfParse(renderMatchPdf(model));
  assert.equal(pdf.numpages, 2);
  assert.match(pdf.text, /PONCTUALITE DEPART/i);
  assert.doesNotMatch(pdf.text, /BLESSURES A.T/i);
});

test("Lot E V4: image-only service brief cannot disappear silently from the PDF", async () => {
  for (const [zone, title] of [["attack", "Service client"], ["midfield", "Expédition"], ["defense", "SST"]]) {
    const causerie = {
      visibleIndicators: ["positions", "arrival", "departure", "temperature"], visibleIndicatorsVersion: 2,
      attack: [], midfield: [], defense: [],
      attachments: { attack: [], midfield: [], defense: [], [zone]: ["data:image/jpeg;base64,TEST-CAPTURE"] },
    };
    const model = build("058", { causerie });
    assert.throws(() => renderMatchPdf(model),
      error => error instanceof MatchExportError && error.status === 422 && error.message.includes(title));
    model.pdfProfile = {
      indicatorIds: ["positions", "arrival", "departure", "temperature"], chartId: "centers",
      dailyBrief: { matchDate: date, [zone]: "Synthèse validée pour la réunion opérationnelle." },
    };
    const parsed = await pdfParse(renderMatchPdf(model));
    assert.equal(parsed.numpages, 2);
    assert.match(parsed.text, /Synthèse validée pour la réunion opérationnelle/);
    assert.match(parsed.text, /Captures sur le site/i);
    model.pdfProfile.dailyBrief.matchDate = "2026-11-11";
    rejected(() => renderMatchPdf(model), 422);
  }
});

test("Lot E V4: reception chart plots actual seconds per position, target and slots", async () => {
  const analysis = { state: "disponible", targetSeconds: 60, items: [
    { label: "13h", start: "13:00", state: "disponible", distinctPositions: 30, meanSecondsPerPosition: 45 },
    { label: "14h", start: "14:00", state: "disponible", distinctPositions: 22, meanSecondsPerPosition: 92 },
    { label: "15h", start: "15:00", state: "indisponible", distinctPositions: 0, meanSecondsPerPosition: null },
  ] };
  const model = build("058", {
    snapshot: { unloadingHourlyAnalysis: analysis },
    pdfProfile: { indicatorIds: ["performance"], chartId: "reception-time" },
  });
  const first = renderMatchPdf(model);
  const parsed = await pdfParse(first);
  assert.equal(parsed.numpages, 2);
  assert.match(parsed.text, /Barres : secondes moyennes par position/);
  assert.match(parsed.text, /Cible : 60 s\/poz/);
  assert.match(parsed.text, /2 créneaux/);
  assert.match(parsed.text, /Positions\/créneau : 22 a 30/);
  model.unloadingHourlyAnalysis.items[1].meanSecondsPerPosition = 54;
  const changed = renderMatchPdf(model);
  assert.ok(!first.equals(changed), "Changing measured seconds must change the chart geometry/colors");
});


test("Lot E V5: compare five PDF summaries with canonical source metrics across all four league configurations", async () => {
  const allConfigs = [
    { id: "bronze", zonageMinutes: 35, loadingSeconds: 185, unloadingSeconds: 70, scoreTargetPercent: 45 },
    { id: "argent", zonageMinutes: 30, loadingSeconds: 165, unloadingSeconds: 60, scoreTargetPercent: 50 },
    { id: "or", zonageMinutes: 25, loadingSeconds: 150, unloadingSeconds: 55, scoreTargetPercent: 60 },
    { id: "platine", zonageMinutes: 20, loadingSeconds: 130, unloadingSeconds: 45, scoreTargetPercent: 70 },
  ];
  for (const criteria of allConfigs) {
    const selectedLeague = matchExportLeague(criteria.id, allConfigs);
    const snapshot = {
      performanceCriteria: { ...selectedLeague.criteria },
      operationalScore: {
        status: "available", targetPercent: criteria.scoreTargetPercent,
        goalsFor: [65, 80, 72, 59].filter(value => value > criteria.scoreTargetPercent).length,
        goalsAgainst: [65, 80, 72, 59].filter(value => value <= criteria.scoreTargetPercent).length,
        indicators: { passRate: 65, loadingPercent: 80, unloadingPercent: 72, possessionPercent: 59 },
        loading: { targetSeconds: criteria.loadingSeconds },
      },
      loadingQuality: { targeted: 8, offTarget: 2, targetedPercent: 80, offTargetPercent: 20 },
      unloadingQuality: { targeted: 72, offTarget: 28, targetedPercent: 72, offTargetPercent: 28 },
      unloadingHourlyAnalysis: {
        state: "disponible", targetSeconds: criteria.unloadingSeconds,
        items: [
          { start: "2026-11-10T21:00:00.000Z", label: "22h", state: "disponible", meanSecondsPerPosition: 30, distinctPositions: 15 },
          { start: "2026-11-10T23:00:00.000Z", state: "disponible", meanSecondsPerPosition: 90, distinctPositions: 30 },
        ],
      },
      zonageDiagnostic: {
        state: "disponible", targetMinutes: criteria.zonageMinutes,
        receivedPositions: 100, qualifiablePositions: 80, latePositions: 14, onTimePositions: 66,
        unqualifiablePositions: 20, anomalyRate: 17.5, coverageRate: 80,
        top5: [{ travelCode: "TEST-RETARD-01", latePositions: 12 }],
      },
      dailyIndicators: {
        agencyCode: "058", referenceDate: "2026-11-09", sourceName: "FAUX-106J.pdf",
        punctuality: { arrivalPunctuality: 96, destinationPunctuality: 92 },
        punctualityTargets: { destinationPunctuality: 88 },
        expedition: { tonnage: 9 },
      },
      hourlyPerformance: [
        { label: "13h", rate: 80, won: 8, total: 10 },
        { label: "14h", rate: 40, won: 2, total: 5 },
      ],
    };
    for (const chartId of PDF_CHART_IDS) {
      const model = build("058", {
        league: selectedLeague, snapshot,
        pdfProfile: { indicatorIds: ["performance", "injuries", "accident-free-days", "arrival"], chartId },
      });
      const parsed = await pdfParse(renderMatchPdf(model));
      assert.equal(parsed.numpages, 2, criteria.id + ":" + chartId);
      assert.match(parsed.text, new RegExp(selectedLeague.label));
      assert.ok(parsed.text.includes("CHG <= " + criteria.loadingSeconds + " s/poz"));
      assert.ok(parsed.text.includes("DECHG <= " + criteria.unloadingSeconds + " s/poz"));
      assert.ok(parsed.text.includes("Zonage <= " + criteria.zonageMinutes + " min"));
      if (chartId === "passes-hourly") {
        assert.match(parsed.text, /Total : 66,7 %/i);
        assert.match(parsed.text, /périmètre distinct du KPI officiel/i);
      } else if (chartId === "reception-time") {
        assert.ok(parsed.text.includes("Cible : " + criteria.unloadingSeconds + " s/poz"));
        assert.match(parsed.text, /22h/);
        // Strict P2 regression: labels must contain the unit exactly once.
        assert.match(parsed.text, /00h/);
        assert.doesNotMatch(parsed.text, /00\s+hh|00hh|00\s+h\b/);
        assert.match(parsed.text, /Positions\/créneau : 15 a 30/);
        assert.match(parsed.text, /Duels au score : 72 %/i);
      } else if (chartId === "loading") {
        assert.match(parsed.text, /Chargements cadrés/i);
        assert.match(parsed.text, /8 \/ 10/);
        assert.ok(parsed.text.includes("Temps par position <= " + criteria.loadingSeconds));
      } else if (chartId === "centers") {
        assert.match(parsed.text, /Source PDF 106J du 2026-11-09/);
        assert.match(parsed.text, /92 %/);
        assert.match(parsed.text, /Objectif 106J : 88 %/);
        assert.match(parsed.text, /pas le seuil de ligue/);
      } else {
        assert.ok(parsed.text.includes("Cible zonage <= " + criteria.zonageMinutes + " min"));
        assert.match(parsed.text, /Hors délai : 14\/80/i);
        assert.match(parsed.text, /TEST-RETARD-01/);
        assert.match(parsed.text, /Couverture.*80 %/);
      }
    }
  }
});

test("Lot E V5: reject internal chart thresholds from an obsolete league even when root criteria match", () => {
  const active = league.criteria;
  const score = makeSnapshot("058").operationalScore;
  rejected(() => build("058", { snapshot: {
    operationalScore: { ...score, targetPercent: active.scoreTargetPercent + 5 },
  } }), 409);
  rejected(() => build("058", { snapshot: {
    operationalScore: { ...score, loading: { targetSeconds: active.loadingSeconds - 10 } },
  } }), 409);
  rejected(() => build("058", { snapshot: {
    unloadingHourlyAnalysis: { state: "disponible", targetSeconds: active.unloadingSeconds + 5, items: [] },
  } }), 409);
  rejected(() => build("058", { snapshot: {
    zonageDiagnostic: { state: "disponible", targetMinutes: active.zonageMinutes + 5 },
  } }), 409);
});

test("Lot E V5: missing source must not masquerade as a zero KPI in charts", async () => {
  for (const chartId of ["loading", "centers", "operational-diagnostic", "reception-time"]) {
    const model = build("058", { snapshot: {
      loadingQuality: null, dailyIndicators: null,
      zonageDiagnostic: { state: "indisponible", targetMinutes: league.criteria.zonageMinutes },
      unloadingHourlyAnalysis: { state: "indisponible", targetSeconds: league.criteria.unloadingSeconds, items: [] },
    }, pdfProfile: { indicatorIds: ["performance"], chartId } });
    const parsed = await pdfParse(renderMatchPdf(model));
    assert.equal(parsed.numpages, 2);
    assert.match(parsed.text, /indisponible|Aucun/i);
  }
});


test("Lot E V5: block charts when the score disagrees with canonical loading, unloading or result counts", () => {
  const root = makeSnapshot("058");
  rejected(() => build("058", { snapshot: {
    operationalScore: { ...root.operationalScore, indicators: {
      ...root.operationalScore.indicators, loadingPercent: 52,
    } },
  } }), 409);
  rejected(() => build("058", { snapshot: {
    operationalScore: { ...root.operationalScore, indicators: {
      ...root.operationalScore.indicators, unloadingPercent: 52,
    } },
  } }), 409);
  rejected(() => build("058", { snapshot: {
    operationalScore: { ...root.operationalScore, goalsFor: 4, goalsAgainst: 0 },
  } }), 409);
});

test("Lot E V6: padded 106J agency code matches the authenticated agency without allowing another", async () => {
  const padded = build("058", {
    snapshot: { dailyIndicators: { agencyCode: "0058", referenceDate: "11 septembre 2026", expedition: { tonnage: 478 }, distribution: { tonnage: 255 }, total: { tonnage: 734 }, punctuality: {} } },
  });
  assert.equal(padded.dailyIndicators.agencyCode, "0058");
  assert.equal((await pdfParse(renderMatchPdf(padded))).numpages, 2);
  const foreign = build("058", {
    snapshot: { dailyIndicators: { agencyCode: "0059", expedition: { tonnage: 999 }, punctuality: {} } },
  });
  assert.equal(foreign.dailyIndicators.agencyCode, "0059", "Foreign 106J is permitted by V8 and retains source attribution");
});

test("Lot E V6: source-dated tonnage cards print exact two-decimal values, never a rounded or summed total", async () => {
  const model = build("058", {
    snapshot: {
      summary: { ...makeSnapshot("058").summary, positions: 1477 },
      dailyIndicators: {
        agencyCode: "0058", sourceName: "RAPPORT-106J.pdf", referenceDate: "11 septembre 2026",
        distribution: { tonnage: 1255.55 }, expedition: { tonnage: 2478.25 }, total: { tonnage: 3733.8 },
        punctuality: { destinationPunctuality: 62 },
        punctualityTargets: { destinationPunctuality: 85 },
      },
    },
    causerie: {
      visibleIndicators: ["tonnage-distribution", "tonnage-expedition", "positions", "destination", "arrival", "departure"],
      visibleIndicatorsVersion: 2, attack: [], midfield: [], defense: [],
    },
    pdfProfile: { indicatorIds: ["tonnage-distribution", "tonnage-expedition", "positions", "destination"], chartId: "centers" },
  });
  const pdf = await pdfParse(renderMatchPdf(model));
  assert.equal(pdf.numpages, 2);
  assert.match(pdf.text, /1 255,55 t/);
  assert.match(pdf.text, /2 478,25 t/);
  assert.match(pdf.text, /Total 3 733,8 t/);
  assert.match(pdf.text, /11 septembre 2026/);
  assert.match(pdf.text, /1 477/);
  assert.match(pdf.text, /62 %/);
  assert.match(pdf.text, /85 %/);
  assert.doesNotMatch(pdf.text, /1\?255|2\?478|3\?733/);
});

test("Lot E V6: all five charts and four league variations keep score and data on two pages", async () => {
  const ids = ["bronze", "argent", "or", "platine"];
  const all = [
    ...config, { id: "bronze", zonageMinutes: 35, loadingSeconds: 185, unloadingSeconds: 70, scoreTargetPercent: 45 },
    { id: "platine", zonageMinutes: 20, loadingSeconds: 130, unloadingSeconds: 45, scoreTargetPercent: 70 },
  ];
  for (const id of ids) {
    const lg = matchExportLeague(id, all);
    for (const chartId of PDF_CHART_IDS) {
      const model = build("058", {
        league: lg,
        snapshot: {
          performanceCriteria: lg.criteria,
          operationalScore: { status: "available", targetPercent: lg.criteria.scoreTargetPercent, indicators: {
            passRate: 75, loadingPercent: 88, unloadingPercent: 80, possessionPercent: 49,
          }, goalsFor: [75,88,80,49].filter(v => v > lg.criteria.scoreTargetPercent).length,
          goalsAgainst: [75,88,80,49].filter(v => v <= lg.criteria.scoreTargetPercent).length },
        },
        pdfProfile: { indicatorIds: ["performance", "injuries", "accident-free-days", "arrival"], chartId },
      });
      const parsed = await pdfParse(renderMatchPdf(model));
      assert.equal(parsed.numpages, 2, id + "/" + chartId);
      assert.match(parsed.text, /Buts marqués|BUTS MARQUÉS/i);
      assert.match(parsed.text, /Duels gagnés|DUELS GAGNÉS/i);
    }
  }
});

test("Lot E V7: all six fully filled brief fields fit two pages without losing final text", async () => {
  const atLimit = (token, length) => {
    const last = " FIN-VALIDATION";
    return (token + " ").repeat(Math.ceil(length / (token.length + 1))).slice(0, length - last.length).trimEnd() + last;
  };
  const longBrief = {
    matchDate: date,
    safety: atLimit("Consigne sécurité", 260),
    priorities: atLimit("Priorité quai", 260),
    attack: atLimit("Information service client", 240),
    midfield: atLimit("Expédition ramasse", 240),
    defense: atLimit("Vigilance SST", 240),
    decisions: atLimit("Arbitrage exploitation", 330),
  };
  for (const count of [4, 6]) {
    for (const chartId of PDF_CHART_IDS) {
      const visible = ["performance", "positions", "arrival", "injuries", "departure", "temperature"];
      const model = build("058", {
        causerie: {
          visibleIndicators: visible, visibleIndicatorsVersion: 2,
          attack: [], midfield: [], defense: [], redCards: "Point de vigilance",
          coach: { priority: "", tactic: "", arbitration: "" },
        },
        pdfProfile: { indicatorIds: visible.slice(0, count), chartId, dailyBrief: longBrief },
      });
      const pdf = await pdfParse(renderMatchPdf(model));
      assert.equal(pdf.numpages, 2, "Two-page output, " + count + " KPI, " + chartId);
      assert.equal((pdf.text.match(/FIN-VALIDATION/g) || []).length, 6,
        "All six field endings must appear in printed output");
      assert.match(pdf.text, /SERVICE CLIENT/i);
      assert.match(pdf.text, /SST/i);
    }
  }
});

test("Lot E V7: excessively long unedited source brief refuses explicitly, not silently cropped", () => {
  const model = build("058", {
    causerie: {
      visibleIndicators: ["performance", "positions", "arrival", "injuries"],
      visibleIndicatorsVersion: 2,
      attack: ["Détail terrain ".repeat(220)], midfield: [], defense: [],
      coach: { priority: "", tactic: "", arbitration: "" },
    },
  });
  assert.throws(() => renderMatchPdf(model), error =>
    error instanceof MatchExportError && error.status === 422
    && /Service client/.test(error.message) && /lignes/.test(error.message));
});


test("P2: reception slots render one correct French hour unit at 23h and 00h in winter and summer", async () => {
  const cases = [
    { stamp: "2026-11-10T22:00:00.000Z", matchDate: "2026-11-10", hour: "23h" },
    { stamp: "2026-11-10T23:00:00.000Z", matchDate: "2026-11-11", hour: "00h" },
    { stamp: "2026-07-01T21:00:00.000Z", matchDate: "2026-07-01", hour: "23h" },
    { stamp: "2026-07-01T22:00:00.000Z", matchDate: "2026-07-02", hour: "00h" },
  ];
  for (const { stamp, matchDate, hour } of cases) {
    const snapshot = makeSnapshot("058");
    const model = build("058", {
      snapshot: {
        match: { ...snapshot.match, date: matchDate },
        unloadingHourlyAnalysis: {
          state: "disponible", targetSeconds: league.criteria.unloadingSeconds,
          items: [{ start: stamp, state: "disponible",
            meanSecondsPerPosition: 42, distinctPositions: 25 }],
        },
      },
      expectedMatchDate: matchDate,
      pdfProfile: {
        indicatorIds: ["performance", "injuries", "accident-free-days", "arrival"],
        chartId: "reception-time",
      },
    });
    const parsed = await pdfParse(renderMatchPdf(model));
    assert.equal(parsed.numpages, 2, stamp);
    assert.ok(parsed.text.includes(hour), stamp + ": expected " + hour);
    assert.doesNotMatch(parsed.text, /\b(?:00|23)\s+h+h?\b/,
      stamp + ": the hour unit must not be duplicated or separated");
    assert.match(parsed.text, /25 pos/);
    assert.match(parsed.text, /Cible : 60 s\/poz/);
  }
});

test("P2: unknown Excel origin is disclosed, never replaced by the signed-in agency code", async () => {
  const model = build("058", {
    snapshot: {
      agency: { code: "058", name: "AGENCE-058" },
      sourceName: "FICHIER_SOURCE_NON_IDENTIFIABLE.xlsx",
      dailyIndicators: {
        agencyCode: "0059", referenceDate: "11 septembre 2026",
        punctuality: { destinationPunctuality: 62 },
      },
    },
  });
  assert.equal(model.agency.code, "058", "The authenticated agency remains 058");
  assert.equal(model.sourceAgency.excel, null, "Unknown is distinct from agency 058");
  assert.equal(model.sourceAgency.pdf106j, "0059", "The original 106J agency is retained");
  const parsed = await pdfParse(renderMatchPdf(model));
  assert.equal(parsed.numpages, 2);
  const expected = "Sources : Excel [origine indéterminée] / 106J [0059]";
  assert.equal(parsed.text.split(expected).length - 1, 2,
    "Every PDF page must disclose the unknown Excel source");
  assert.doesNotMatch(parsed.text, /Sources : Excel \[058\]/,
    "The authenticated workspace cannot be used as a fabricated Excel source");
});

test("P2: known Excel origin remains explicit even when it differs from the workspace", async () => {
  const model = build("058", {
    snapshot: { agency: { code: "058", detectedCode: "059" } },
  });
  assert.equal(model.sourceAgency.excel, "059");
  const parsed = await pdfParse(renderMatchPdf(model));
  assert.equal(parsed.numpages, 2);
  assert.match(parsed.text, /Sources : Excel \[059\]/);
  assert.doesNotMatch(parsed.text, /Sources : Excel \[origine indéterminée\]/);
});

test("PDF scoring ribbon: 2–6 weighted KPI, percentages, missing source and targets never overlap",async()=>{
  // The actual engine provides the same profile used by the server export.
  // Include a long 106J label, missing rates, and the maximum six-item width.
  const selectedIds=[
    "passRate","loadingPercent","unloadingPercent",
    "temperatureReturn","arrivalPunctuality","destinationPunctuality",
  ];
  const labels=new Map(SCORE_KPI_CATALOG.map(item=>[item.id,item.label]));
  const actualSnapshot=makeSnapshot("058");
  for(let count=2;count<=6;count++){
    const profile={version:1,indicators:selectedIds.slice(0,count).map((id,i)=>({
      id,targetPercent:i%2?65:null,goalsFor:1+i%3,goalsAgainst:1+(i+1)%3,
    }))};
    const scored=evaluateScoreRules(actualSnapshot,profile,league.criteria.scoreTargetPercent);
    const model=build("058",{pdfProfile:{
      indicatorIds:["performance","injuries","accident-free-days","arrival"],
      chartId:"passes-hourly",
    }});
    model.score={...model.score,status:scored.status,
      goalsFor:scored.goalsFor,goalsAgainst:scored.goalsAgainst};
    model.scoreCustomization={...scored,customized:true,
      scoreRulesRevision:"synthetic-"+count,changedAt:"2026-11-16T00:00:00.000Z"};
    const pdf=renderMatchPdf(model);
    const parsed=await pdfParse(pdf);
    assert.equal(parsed.numpages,2,"Two-page limit with "+count+" scored KPI");
    assert.match(parsed.text,/SCORE PERSONNALISÉ/);
    const raw=pdf.toString("latin1");
    // A selected 106J punctuality leaves the supplemental indicator ribbon
    // exactly as it leaves the on-screen carousel. It appears only once,
    // inside the football score, rather than being printed in both places.
    const supplementalArrival=(raw.match(/Tm \(PONCTUALITE ARRIVAGE\) Tj ET/g)||[]).length;
    assert.equal(supplementalArrival,count>=5?0:1,
      count+" KPI: promoted 106J rate must not be duplicated in the PDF");
    const commands=[...raw.matchAll(/\/F([12]) ([0-9.]+) Tf 1 0 0 1 ([0-9.]+) ([0-9.]+) Tm \(([^)]*)\) Tj ET/g)]
      .map(match=>({
        bold:match[1]==="2",size:Number(match[2]),
        x:Number(match[3]),y:Number(match[4]),text:match[5],
      }));
    for(let i=0;i<count;i++){
      const item=scored.indicators[i];
      const left=29+i*784/count,right=left+784/count;
      const near=(y,search)=>commands.find(c=>c.y===y&&c.x>=left&&c.x<=right&&(!search||c.text===search));
      const label=near(314,item.label.toUpperCase());
      assert.ok(label,count+" KPI item "+i+" label '"+labels.get(item.id)+"' not printed");
      const val=near(291);
      const target=near(292,"> "+item.targetPercent+"%");
      const goals=near(302,"+"+item.goalsFor+" / -"+item.goalsAgainst);
      assert.ok(val&&target&&goals,count+" KPI item "+i+" missing value/target/weights");
      const expected=Number.isFinite(item.value)
        ?new Intl.NumberFormat("fr-FR",{maximumFractionDigits:1}).format(item.value).replace(/[\u202f\u00a0]/g," ")+" %"
        :(count>=5?"N/D":"Indisponible");
      assert.equal(val.text,expected,"Source percentage/availability, "+count+" KPI item "+i);
      // Page.text estimates Helvetica-Bold width with factor .55, and the
      // targets/goal weights with .50. The score layout reserves a strict gap.
      const valueEnd=val.x+val.text.length*val.size*.55;
      const labelEnd=label.x+label.text.length*label.size*.55;
      assert.ok(valueEnd<=Math.min(target.x,goals.x)-1.5,
        count+" KPI item "+i+": metric text overlaps target/weights");
      assert.ok(valueEnd<=right-5,
        count+" KPI item "+i+": metric spills into adjacent column");
      assert.ok(labelEnd<=right-5,
        count+" KPI item "+i+": long KPI label spills into adjacent column");
      assert.ok(val.x>=left+14,
        count+" KPI item "+i+": metric starts before left padding");
    }
    if(count>=5){
      assert.match(parsed.text,/N\/D : indisponible/);
      assert.match(parsed.text,/N\/D/);
    }else{
      assert.doesNotMatch(parsed.text,/N\/D : indisponible/);
    }
  }
});

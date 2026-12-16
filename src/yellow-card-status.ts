import type { Snapshot } from "./types";

export function yellowCardStatus(audit: Snapshot["yellowCardAudit"]) {
  if (!audit) return { temperature: "0", loading: "0", empty: "Aucun carton jaune dans la plage active.", notice: "" };
  const temperature = audit.matrix.temperatureAvailable;
  const loading = audit.matrix.loadingAvailable;
  const partial = !temperature || !loading;
  const uncertain = (audit.matrix.incompleteLoading ?? 0) > 0 || (audit.matrix.incompleteTemperature ?? 0) > 0;
  return {
    temperature: temperature ? String(audit.byReason.temperature) : "Indisponible",
    loading: loading ? String(audit.byReason.loading) : "Indisponible",
    empty: partial || uncertain
      ? "Aucun carton jaune confirmé dans les catégories vérifiables."
      : "Aucun carton jaune dans la plage active.",
    notice: [
      !temperature ? "Température indisponible : la prise de température ou son attribution ne peut pas être vérifiée." : "",
      !loading ? "Chargement à quai indisponible." : "",
      (audit.matrix.incompleteLoading ?? 0) > 0 ? "Certaines situations de chargement ne permettent pas de confirmer une infraction." : "",
      temperature && (audit.matrix.incompleteTemperature ?? 0) > 0 ? "Certaines absences de température n’ont pas d’opérateur admissible à sanctionner." : "",
    ].filter(Boolean).join(" "),
  };
}

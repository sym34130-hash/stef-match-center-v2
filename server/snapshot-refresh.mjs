// Absence remains absence. Recalculation is useful only if a current source
// really supplies a numeric target that the saved snapshot does not contain.
export function hasRecoveredPdfTargets(previous,current){
 return Object.keys(previous?.punctuality??{}).some(key=>
  !Number.isFinite(previous.punctualityTargets?.[key]) && Number.isFinite(current?.punctualityTargets?.[key]));
}

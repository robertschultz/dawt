import { Box3, Matrix4, Vector3 } from 'three';

// The companion outfits contribute to the asset height. These stage heights
// bring the visible faces into balance while retaining each model's silhouette.
const referenceHeight = { dot: 1.76, bear: 2.25, fox: 2.65 };
const airGap = .07;
export const ensembleSpacing = 2.23;
export const takeoverSpacing = 2.67;

export function performerScale(slug, height) {
  if (!Number.isFinite(height) || height <= 0) throw new Error('The performer has no visible height');
  return (referenceHeight[slug] ?? referenceHeight.dot) / height;
}

export function performerViewWidth(count, takeover, furniture) {
  if (takeover) return 7.8;
  if (count > 1) return 7;
  return furniture ? 6.2 : 4.7;
}

export function createPerformerClearance() {
  const local = new Box3();
  const rotation = new Matrix4();
  const origin = new Vector3();

  function topUnderPerformer(prop, pivot, offset) {
    if (!prop || local.min.x + pivot.x >= prop.max.x || local.max.x + pivot.x <= prop.min.x ||
        local.min.z + pivot.z >= prop.max.z || local.max.z + pivot.z <= prop.min.z) return 0;
    return prop.max.y + offset;
  }

  return (body, pivot, table, crates, crateOffset = 0) => {
    rotation.compose(origin, pivot.quaternion, pivot.scale);
    local.copy(body).applyMatrix4(rotation);
    const surface = Math.max(0, topUnderPerformer(table, pivot.position, 0),
      topUnderPerformer(crates, pivot.position, crateOffset));
    pivot.position.y = Math.max(pivot.position.y, surface - local.min.y + airGap);
  };
}

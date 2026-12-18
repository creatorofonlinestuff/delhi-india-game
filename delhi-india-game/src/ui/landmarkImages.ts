import gurugramImg from '../assets/images/gurugram_spr_start_1796663799965.jpg';
import kmpImg from '../assets/images/kmp_expressway_viaduct_1796663799534.jpg';
import chandigarhImg from '../assets/images/chandigarh_sector_grid_1796663800131.jpg';
import pinjoreImg from '../assets/images/pinjore_parwanoo_foothills_1796663800312.jpg';
import kumarhattiImg from '../assets/images/kumarhatti_pine_switchbacks_1796663802717.jpg';
import kasauliImg from '../assets/images/kasauli_ridge_arrival_1796663802789.jpg';
import type { LandmarkImageKey, LandmarkWaypointMeta } from './landmarkThumbnails';

const AI_LANDMARK_IMAGES: Record<LandmarkImageKey, string> = {
  gurugram: gurugramImg,
  kmp: kmpImg,
  chandigarh: chandigarhImg,
  pinjore: pinjoreImg,
  kumarhatti: kumarhattiImg,
  kasauli: kasauliImg,
};

export function resolveWaypointImageSrc(wp: LandmarkWaypointMeta): string {
  if (wp.imageKey && AI_LANDMARK_IMAGES[wp.imageKey]) {
    return AI_LANDMARK_IMAGES[wp.imageKey];
  }
  return wp.imageSrc;
}

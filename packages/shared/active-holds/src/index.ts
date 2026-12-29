export {
  boardLighting,
  detectMapped,
  detectProjected,
  detect,
  automaticHolds,
  DEFAULT_THRESHOLD,
  type Lighting,
  type Point,
  type Scan,
} from './detect';
export { holdName, projectGrid, scanSize, type Cell } from './grid';
export { lightRanking, lightSearch, type LightSignal } from './light-search';
export { moonFrameRanking, type FrameRanking } from './moon-context';
export { confirmRepeatedLights, type LightMoment } from './repeated-lights';
export { features, type PixelImage } from './features';
export { predict, type Model } from './score';
export { projectHolds, referenceHolds, type HoldMap } from './hold-map';
export { diffuseConfidence, glowFeatures } from './glow';
export { findPanelEdges } from './panel-edges';
export { locateBoard } from './registration';

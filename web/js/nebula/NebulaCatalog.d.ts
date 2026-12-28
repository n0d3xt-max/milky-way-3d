import * as THREE from "../../vendor/three.module.min.js";

/**
 * @typedef {'emission' | 'reflection' | 'planetary' | 'snr' | 'dark' | 'bipolar'} NebulaType
 * @typedef {'blister' | 'pillars' | 'planetary' | 'snr' | 'bipolar' | 'reflection' | 'dark'} NebulaMorphologyPrior
 * @typedef {'SHO' | 'HOO' | 'RGB'} NebulaPalettePreset
 *
 * @typedef {Object} NebulaCustomPalette
 * @property {string} primary
 * @property {string} secondary
 * @property {string} dust
 *
 * @typedef {Object} NebulaEntry
 * @property {string} id
 * @property {string} name
 * @property {NebulaType} type
 * @property {NebulaMorphologyPrior} [morphologyPrior]
 * @property {number} ra
 * @property {number} dec
 * @property {number} distanceLy
 * @property {number} angularSizeArcmin
 * @property {{ rollDeg?: number, pitchDeg?: number, yawDeg?: number }} [orientation]
 * @property {number} seed
 * @property {NebulaPalettePreset | NebulaCustomPalette} palette
 * @property {string} [referenceTextureUrl]
 * @property {number} [particleCount]
 * @property {string} [note]
 */

export {};

// SPDX-License-Identifier: MIT
// Exact-image evidence, not an executable firmware emulator or live driver.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { STM_SHA256, verifyRanges } from './stm32_hardware_audit.mjs';

// Half-open ranges bind reviewed instructions to the original image, not raw code.
export const CMD1_ANCHORS = [
  ['refresh-and-adc',0x3e0,0x444,'45a056572c3f08adef467ffcd1fa9c49872967a90dbc4b82b85d36e950c5446a'],
  ['config-queue-consumer-and-clear',0x484,0x4e2,'16129619c9d365240579aa1c4aa137201319849c72f82d89c271544f9274be05'],
  ['timing-config',0x508,0x524,'4a6fe84812efc53d8e40827d1d9841a0645d26fb8e6f9ba4680e4cff11816670'],
  ['lifecycle-start',0x57c,0x628,'b6637066e0eca5d16a2f2d04c97eb16d8fc704edf3256faacdb6a8e73a4ee813'],
  ['primary-press-path',0x628,0x780,'aad5ce0fb0af10c56bb44ac20a2d7d82da51d925e391b4daf06460054cc4b9c7'],
  ['secondary-input-path',0x780,0x86c,'074500d016870cedba56eb377075b4820ea76cea4e6c635470448ef532d7d83e'],
  ['lifecycle-stop',0x86c,0x8b4,'0cecbc6819e356dd78e1021d487d53a83450f36f8708558aa506062416a41f7f'],
  ['main-loop',0xa76,0xc48,'6994df2c0b2d29af3f7e29b08f2f62200e7b5130f53600679d841a44ec1a508b'],
  ['cmd1-copy-and-cmd2-queue',0x12a4,0x12f8,'b178ce76f60e8cae41a97c4ad95e626585b50efae173a72eb7b57c890069a7ed'],
  ['dispatch-literals',0x1418,0x1428,'12418a42a1654e8404dad7407dba68b6d2487cb62555e4ea48ff5f00b9deecbb'],
  ['request-ack',0x14dc,0x1578,'e216f86e3d272ba1a390bf94da5ed061bdf250ed94fcb145ab6b96a8c24ccb73'],
  ['pending-config-drain',0x1764,0x17bc,'bf3012114e0298dbe69e4577da182fdee1999d25a1918770b50bbb528cf9741c'],
  ['cached-snapshot',0x17bc,0x184c,'f2539d7ba0220da3811cc3ab56959f275e9a2f19dab28738b1f5e30f99c36c79'],
];

export function audit(image) {
  if (!Buffer.isBuffer(image) || image.length !== 18592 ||
      createHash('sha256').update(image).digest('hex') !== STM_SHA256)
    throw new Error('Unexpected STM32 image: exact factory RC image required');
  const verifiedRanges = verifyRanges(image, CMD1_ANCHORS);
  if (image.readUInt32LE(0x141c) !== 0x2000020c || image.readUInt32LE(0x1844) !== 0x2000020c)
    throw new Error('Snapshot cache literal addresses disagree');
  return {
    imageSha256: STM_SHA256, verifiedRanges,
    status_read: {cache: '0x2000020C', length: 6, copyAt: '0x12BA', buildAt: '0x17BC',
      consumesEventFlags: false, reliableDeduplicationEstablished: false},
    publication: {onSpiStart: '0x5FC', dirtyCheck: '0x3E0', dirtyMask: 4, refreshCallInMain: '0xB2E'},
    primaryInput: {port: 'PC15', flags: {releaseOverThreshold: 2, one: 4, two: 8, moreThanTwo: 16},
      durationThresholdStateOffset: '0x3E', sequenceThresholdStateOffset: '0x3C',
      livePressMappingVerified: false},
    secondaryInput: {port:'PB3', releaseFlag:128, firstTimeThresholdFlag:32, secondTimeThresholdFlag:64,
      physicalFunctionVerified:false},
    currentLevel: {port:'PB6', mask:1, physicalFunctionVerified:false},
    conditionalClear: {queueHandler:'0x12C8', applyAt:'0x4AA', controlMask:2,
      keptFlagMask:1, clearsReasons:true, marksDirty:true, ACKProvesPublication:false},
    rawData: {ADCMeasurementStateOffset:'0x2C', adcUnitsVerified:false, RCCStatusFlag:4},
    physicalWiringVerified:false, deviceAccessed:false,
  };
}

const isByte = n => Number.isInteger(n) && n >= 0 && n <= 0xff;

// Isolated state-machine fixture for the specific conditional clearing branch.
// No GPIO, SPI, timer, command encoder or firmware-confirmation side effects.
export function modelQueuedControlClear(state, control) {
  if (!state || !isByte(state.flags) || !isByte(state.reasons) || !isByte(control) ||
      !Number.isInteger(state.dirty) || state.dirty < 0 || state.dirty > 0xffff)
    throw new TypeError('Expected modeled byte fields and uint16 dirty field');
  const clearApplied = Boolean(control & 2) && Boolean((state.flags & 0xfe) || state.reasons);
  return {
    ...state,
    flags: clearApplied ? state.flags & 1 : state.flags,
    reasons: clearApplied ? 0 : state.reasons,
    dirty: clearApplied ? state.dirty | 4 : state.dirty,
    control: clearApplied ? control & 0xfd : control,
    clearApplied,
  };
}

// Model only the CMD1 handler reading the prebuilt cache: no destructive read.
export function modelReadCachedStatus(cache) {
  if (!Buffer.isBuffer(cache) || cache.length !== 6) throw new TypeError('Expected six-byte cache');
  return Buffer.from(cache);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node stm32_cmd1_audit.mjs PRIVATE_LOCAL_SENSOR_BTN_BIN');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2])), null, 2));
  } catch (error) {
    console.error('STOP:', error.message);
    process.exitCode = 2;
  }
}

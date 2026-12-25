// SPDX-License-Identifier: MIT
// Offline static-evidence verifier; does not execute firmware or access a device.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
export const STM_SHA256 = '54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6';
const hash = data => createHash('sha256').update(data).digest('hex');
// Half-open image offsets, SHA-256 of exact reviewed code ranges. No firmware bytes embedded.
export const ANCHORS = [
  ['lifecycle-start', 0x57c, 0x628, 'b6637066e0eca5d16a2f2d04c97eb16d8fc704edf3256faacdb6a8e73a4ee813'],
  ['lifecycle-stop', 0x86c, 0x8b4, '0cecbc6819e356dd78e1021d487d53a83450f36f8708558aa506062416a41f7f'],
  ['cpu-deep-sleep-path', 0x8b4, 0xa18, 'e051a0996069b33afa3ebac4f3f22b39a4e3cef04b46d5f10e5e560ec12688c1'],
  ['cpu-wfi-helper', 0x3384, 0x33c0, '58d736aa5f7a61c77f801f86713d1b0facce5d7aed6580416d111ee06f24998b'],
  ['gpio-initialization', 0xc4c, 0xdac, '9eda0598bea1a22fd56d0883dbffebefaa7fa07dde003cb60c05f3c73b1d9158'],
  ['gpio-config-and-read', 0x30c0, 0x3346, 'd8074e4c6158399cbc2cf49e2f221763774dd1c08cc5dd0c81de991b550d8449'],
  ['gpio-write-helper', 0x3346, 0x3350, '9b15564b5cb439e5835e8eee7ed6da6bc4d3102316e7a7d7561d2a8e77999aa3'],
  ['spi-initialization', 0x1578, 0x16f0, '3f8cd6114be26272a7b4d29f7809029054705d61e16195e5d3bbac4c4005387b'],
  ['spi-stop', 0x16f0, 0x1744, '73f86903648c42a33e24608a591260e1e40fff06136fb7800ff9332e37bf22bb'],
  ['alternate-gpio-config', 0x2670, 0x2720, 'd000f5305f4284311bdf4aec0677244a83ae0ccdb4250836ba2cdf28fcb237aa'],
  ['startup-descriptors', 0xa18, 0xb08, 'f9ba23ffb7b979d659086effa3d18c583d92d9f418bdee236827aeca0949f4cd'],
  ['main-lifecycle-branch', 0xb08, 0xc34, '3b3239edb3056562385a61995eb8839ad7661c60458a129c2d0c9c69d081a344'],
  ['cmd2-handler', 0x12c8, 0x12f8, '85755d4b7861c0ff44d4dfbe95f39fd44880dbf32b6539bfd2b141517a1d9d80'],
  ['pattern-consumer', 0x484, 0x57c, 'b43de05cbd677feb7aada9e3825d35c833c9820a1c06ca5ca95dc280527551d0'],
  ['descriptor-dispatch', 0x2bc, 0x370, 'c10fbd4c777685b47ea43ce83c02f974ac5ea8036b691f44333ba9336d7774f7'],
  ['descriptor-time-read', 0x250, 0x2bc, 'a43d85859f8d02eae189e93c41e2d56774cee81533118decd5a080dc1b19a148'],
  ['descriptor-mode-table', 0x46d4, 0x46f0, '13b055221cf0ea5833441edc108d87d5aa3bb2742fe9f48830d4acd65a71643b'],
  ['descriptor-write', 0x234, 0x250, 'a21a99131f159dee50ffa41a6f4b7d99164b39d50eae9ad4eaea49140409430f'],
  ['pc15-poll', 0x628, 0x780, 'aad5ce0fb0af10c56bb44ac20a2d7d82da51d925e391b4daf06460054cc4b9c7'],
  ['pb3-poll', 0x780, 0x86c, '074500d016870cedba56eb377075b4820ea76cea4e6c635470448ef532d7d83e'],
  ['snapshot-pulse', 0x17bc, 0x184c, 'f2539d7ba0220da3811cc3ab56959f275e9a2f19dab28738b1f5e30f99c36c79'],
  ['adc-init', 0xe58, 0xef8, '18677fcc66923993910618638333f64e089b8f74ae201f34631067324b941195'],
  ['adc-sample', 0xf94, 0x10e0, '47748507403e08afae7a06127bc1c90ccef2dbb4a2f2afe74ede4ab8d4b4ad2f'],
  ['snapshot-trigger', 0x3e0, 0x404, '49713a749e66221e64291e68dccd2dfddefd5b3de50889da180dbe23e2b3d4be'],
];
export function verifyRanges(image, anchors) {
  if (!Buffer.isBuffer(image)) throw new TypeError('Expected Buffer');
  for (const [label, start, end, digest] of anchors) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > image.length) throw new Error('Invalid range: ' + label);
    if (hash(image.subarray(start, end)) !== digest) throw new Error('Code-range mismatch: ' + label);
  }
  return anchors.length;
}
export function audit(image) {
  if (!Buffer.isBuffer(image) || image.length !== 18592 || hash(image) !== STM_SHA256) throw new Error('Unexpected STM32 image: exact factory RC image required');
  const verifiedRanges = verifyRanges(image, ANCHORS);
  return {
    imageSha256: STM_SHA256, imageBytes: image.length, verifiedRanges,
    scope: 'Exact-image anchors for manually reviewed STM32L0-compatible register operations; not a disassembler or physical pinout',
    gpioEvidence: {
      initialization: { outputsLow: ['PA2','PA3','PA8','PA9','PA10','PA15','PB0'], outputsHigh: ['PA1'], analog: ['PA13','PB1'], inputs: ['PC14','PC15','PB3','PB6','PB7'], fallingEdgeInterrupt: ['PC15','PB3'], risingEdgeInterrupt: ['PB6'] },
      spi1: { alternateFunctionZero: ['PA4','PA5','PA6','PA7'], electricalNetUnknown: true },
      lifecycle: { pin: 'PA1', start: 'high before SPI1 startup', stop: 'low before SPI1 shutdown', physicalPowerNetUnknown: true },
      patterns: { source: 'CMD2 bounded bytes 1–3', descriptorPins: ['PA8','PA9','PA10'], modes: {0: 'no operation', 1: 'target high', 2: 'target low', 3: 'timed divisor 450', 4: 'timed divisor 200', 5: 'timed divisor 50', 6: 'timed divisor 1000'}, physicalColorUnknown: true },
      snapshot: { pin: 'PC14', sequence: ['latch high','output','latch low','input'], physicalNetUnknown: true },
      adc: { pin: 'PA3', sequence: ['high during conversion path','low on return'], physicalNetUnknown: true }
    },
    cpuLowPowerEvidence: { pwrCr: 'bits 0-1 cleared then bit 0 set', scbScr: 'SLEEPDEEP set before WFI then cleared on return', actualWakeVerified: false },
    physicalWiringVerified: false,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node stm32_hardware_audit.mjs PRIVATE_LOCAL_SENSOR_BTN_BIN');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2])), null, 2));
  } catch (error) {
    console.error('STOP:', error.message);
    process.exitCode = 2;
  }
}

// SPDX-License-Identifier: MIT
// Offline evidence for the PC15 input gate, CMD8/CMD9 and the stock host sequence.
// Not a driver or firmware emulator: no device, SPI, GPIO or network access.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { STM_SHA256, verifyRanges } from './stm32_hardware_audit.mjs';
import { call0Target, l32rAddress } from './esp_stm_transport_audit.mjs';

export const ESP_SHA256 = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const IROM = 0x40208000, IROM_BYTES = 0x84020, IRAM = 0x40100000;
const STATE = 0x20000094;

// Half-open image offsets, SHA-256 only. No firmware bytes embedded.
export const STM_REARM_ANCHORS = [
  ['gate-check-block-then-armed',0x628,0x63e,'3e3b6ee8c32191bcc84cef42b36b47814dc73b3b862d50890a6ce2041e648d7a'],
  ['press-start-requires-armed',0x662,0x688,'8c550dd5ab1694bb3ced030d7035e406fbc60e2b08be8912d1c2d7f6f6fb0549'],
  ['press-restart-timestamp',0x692,0x6a2,'ab54ccc3f7cf1c0c0b117d6fe941a8ff59eea59d95e2f0e371a3b3238b4eb5d7'],
  ['finalize-disarms',0x6ae,0x6b6,'cc16410ea21f431a8e97e84434be7800face83fe8b38dd0b1e0e3f9ac160118c'],
  ['sequence-window-while-held',0x70c,0x73a,'2fedfab384eb1838507ba495cf9c1c075508642d1f8e0f2d111d980e86072d65'],
  ['release-uses-press-start',0x6da,0x70c,'317e4e4ed787813c86514183f65ed966d970830aaa3daa6f842797700196c405'],
  ['drain-and-config-dispatch',0x484,0x49a,'08cabbfbdffc6c2b197ecb1f51b2ec93433b8c2532fdcc1eedc1604ebe266d3c'],
  ['cmd2-clear',0x4aa,0x4e2,'8de3b0dc3794e655e2c8901a9daf05ea195d1895926f789597a91936b3d5c302'],
  ['cmd3-store',0x508,0x524,'4a6fe84812efc53d8e40827d1d9841a0645d26fb8e6f9ba4680e4cff11816670'],
  ['cmd8-flag-test',0x524,0x52a,'be91724d3dac17980a704cdafd22aada307564055bf57f3d6fbf89d9d1dbaf3e'],
  ['cmd8-arm',0x560,0x56a,'fc27b07f3eeb7c41d3c19a8b7e06fa161e233ceec8c1e167c5e60cea12ecad8b'],
  ['cmd9-flag-test-and-block',0x52a,0x536,'eb6b24bc397e7b720eef8bf6143c986bb0b1dac9e19964bef134d6f54a06d721'],
  ['boot-state-memset',0xa2e,0xa3a,'2e2eb50b9434e6cb336ed5a54d3788dc038322e20c22cc1e51996d9664066977'],
  ['boot-arm',0xa98,0xaa6,'66f74fac720450f1f4114b2960c1b793d1bb9280ff0b02378000724955a03640'],
  ['stop-unblocks',0x86c,0x87c,'bc6d31bac3baf6fb47680477eed95fb21f8285345de6ba9743fb3f282f9ef3de'],
  ['stop-active-gate',0x87c,0x886,'3e42e43dc6c42e09a84952bfb26d08a78a9038e2e5453e7b3f400c60758b965e'],
  ['sleep-arm',0x96a,0x976,'007d0310ba3b4082e2cf27d84973deccdb7b226a3dc7290406ee807942729790'],
  ['sleep-stops-active-first',0x976,0x97e,'24fed7e1404e9f96c981869c7173cf3ffaee27568d3a40d505d5a753f7ff60da'],
  ['sleep-stop-call',0x9e4,0x9ea,'4371e4ceb481b7cdc6cd40dc51cab9cc564ec17a8d020b9db2eb3df1bb268864'],
  ['sleep-mode-entry',0x9be,0x9d6,'ab4fc25d66f6299385717d865c44a534ca1d2a1cbc786a25f1362447927c7cb9'],
  ['stop-mode-not-standby',0x3384,0x33b6,'ca8a14af992090881b87d52ca49bb6f24e6aa0deee9a111b8c95b87dcdc7f53f'],
  ['loop-inactive-to-sleep',0xb78,0xba2,'5ecbf41008efc97d623b0636d04c2ccaf747101734411bdf501e8093a23d737f'],
  ['loop-sleep-zero-argument',0xc1e,0xc26,'b6828b02ef5c84cbac1ab3894015505b91d6fa23d2a61fc29de4042c284d32a9'],
  ['sleep-interval-constant',0x370,0x378,'ea725c516049666eebaf14b8b0bf6f04e0ebdad3e8a9d87aca77fa01e56902a2'],
  ['level-gates-timeout',0xafe,0xb08,'4fb74d5d4ff455e67a1db4365d93fba67319e4f5485dbddc580bb677ab8bc3d5'],
  ['timeout-stops-link',0xb62,0xb78,'1e84978c8fbfdf7c4a5c73f406df5efab30b120b972243c75947b8283aef301f'],
  ['start-clears-mailbox',0x168e,0x1698,'48965e1178c52df85dd50c583322eab4c77f6af5f20710364c081b572230c9e0'],
  ['mailbox-drain',0x1764,0x17b0,'3a5a6b886ed0e0a916c11c4a20767cbc013e38d89e1cc6bd453a62ceae3335b9'],
  ['command-dispatch',0x12a4,0x12ba,'b399e7772b1a4f7ec10e02b4757c88cf5ee5372f203ce3d7916268c12227df6c'],
  ['cmd3-queue',0x12f8,0x1324,'7f9d5cddfdb038de5d34d374cac975fe57687ef8226544e38971b6b7fe355d36'],
  ['cmd8-queue',0x1376,0x1386,'921dd76a4a1e517fa496c1da68b9240acc65d829a40ec48165901c0e2180f103'],
  ['cmd9-queue',0x13ea,0x13f8,'00bac2c08f02220ef70f5b9557f92c0759eca7cb98f5ad58ac1d9bd725a7458e'],
  ['dispatch-table',0x4704,0x472c,'4a8aa6fff13a5a9126bf25549cc18204b31e81c37fe7efe91c3bf046f0fbff63'],
  ['reset-status-bit',0xa76,0xa8a,'0cee8dd523791a9668858361c9f1daf0b6a10c14afd7c46ed926c30d9e5811b0'],
  // Wire parser, outputs and wake.
  ['parser-idle-sync',0x1428,0x1470,'debd5fbda2fd33da7ebea0378e424e1e4fc9e9e2d6d770f27050c6a9cb26abed'],
  ['parser-length-bound',0x1470,0x14a4,'bd75ece82fcc81c520460a44462498a4d104be3c575a017e830f04add7f917fd'],
  ['parser-checksum',0x14a4,0x14dc,'c308f9c487e1c9e1fbbd8fa5f4d384542047c7260aabb8a56f6cb3aaeab62795'],
  ['parser-dispatch-result',0x14dc,0x152e,'c987192c7ff47d3054eac45757194ae284e871e53f2280af989fddb8f9982649'],
  ['parser-response-drain',0x152e,0x1550,'c46abc44a4e2a0a677b2507d927ee3d7c95b03f8112552d20649e744929d2f23'],
  ['parser-reset-on-start',0x16bc,0x16c2,'9ce7afeb56dda4c9b822e2e6e222ecaefb278ace55ff4761ed33f591b7d1c2f3'],
  ['spi-interrupt',0x184c,0x18bc,'a196be18f1d9a2985993ea54f877197659978eef4e0f1fc64700f9856c497183'],
  ['checksum-helper',0x126c,0x1296,'7e76284593a7831fb89de4bf975bfafc2719e3075de77d00e8832d0a1dbfeb30'],
  ['cmd2-bounds-and-queue',0x12c8,0x12f8,'85755d4b7861c0ff44d4dfbe95f39fd44880dbf32b6539bfd2b141517a1d9d80'],
  ['cmd4-queue-and-echo',0x1324,0x134e,'411c21bff4f0c520487e3dd5f4e4d8b6fdf32b80c89be01e7217b1fb4ed7f3cf'],
  ['handler-reject-returns',0x13f8,0x1416,'fbdc0227a82fa235c7fe58ef17c38b1327e707c2e4f7e75740b24f40b2a4bdff'],
  ['gpio-initial-levels',0xc96,0xcba,'bcb780f3127e91be88ba2735c2516fb2103926c98500b0e447a3ce9422fae514'],
  ['gpio-output-modes',0xce8,0xd0a,'787ca72402064e389d938cb9cd5674c8e03fdd97140a13632d98a1ca092188c7'],
  ['boot-idle-levels',0xa56,0xa76,'063a3b1ec0fb8850116bf8e33bf63b9d05befa8ec7b009d6d300084c5f8553e8'],
  ['start-low-side-levels',0x57c,0x5ae,'839481cb029da21a868e2452dd01d1a8b8c13076d899ee9ea82e39c6684bf3af'],
  ['start-enable-high',0x5e8,0x5f8,'82c55e8c9475c4f7987040b286a61641a9c2af6a1454927de29ba4433fd3ec4d'],
  ['start-default-deadline',0x606,0x614,'5e1fbb0cb8e8d409a47b3b7cbc87bc765bfca189aa613bbc58a9ac7ba1152437'],
  ['stop-enable-low',0x886,0x8b0,'c5696b8d6aece67ab5c1a45fb148e9fcd0cc79e780ff2071073d3fed796b68ed'],
  ['sleep-idle-levels',0x938,0x96a,'8af4072f9fa772c04285b6d4ef950cf2412b1ca2996ce64f1c8453d9319397d3'],
  ['sleep-analog-pins',0xdac,0xde4,'9f3a4492ac03b297dac5094f629b6ff869bbcc6e2c9eb3a91653996fa5ea78da'],
  ['wake-restores-pins',0xde8,0xe50,'7e60deeda78e7ff2559b6f468dfc2954657e7db516ade149329a995a95f8867e'],
  ['deadline-setter',0x468,0x480,'8cf7fe5e74a62f999acb3373fb884901890173933bba4d09c1da5c3caf9f2dc8'],
  ['timebase-prescaler',0x10e4,0x1114,'7baf98c2ad27029d31876fb7b146235506d5ce596ceead3f814bc4701f776895'],
  ['timebase-clock-select',0x912,0x92a,'172a048d0409632946cfd1fc044b89e1ffd206870711bae3fa2d9b173365e72f'],
  ['wake-by-pc15',0x658,0x662,'c92934677024fc3e8019049e370ec30da5722104a28632c7affd5ab625649a02'],
  ['wake-by-pc15-start',0x68a,0x692,'4e3ac0b824a895821bd95e9d806b853c9ff5efa1c0a9a0e36a1859c72978773a'],
  ['wake-by-pb3',0x796,0x7c2,'d139d9aae97d7f0d53c79d1e8125707533b646ea7f107e1eeed94058ec26f4cf'],
  ['wake-by-period',0xba2,0xbce,'2dbd16f9e3f99ce05f4ec279fd48c1075e4b4d902ab3e524f3746f66464d1933'],
  ['wake-by-pb6',0xbd2,0xc1e,'fc9d4f9693ffba65d67c34271640fff8a12d724553751acfb66387ad6a0b054e'],
  // CMD7 backup registers and reasons.
  ['cmd7-handler',0x1386,0x13ea,'ff8c8456347ca4d4f4581b64086f1ae7014b7bd11ffe88dc0cf61e60e5819e7f'],
  ['backup-register-access',0x25c4,0x25dc,'ad5079f64ac87a40c996a5eb33e6f111b2419f3cfcaf9968a1a35a8b80a8cb95'],
  ['start-saves-reasons',0x5b8,0x5d6,'3d2afeac654f2edd08cbef7ec4b5e048f87351611f1454e4c8130c83dfe77684'],
  ['boot-restores-reasons',0xaaa,0xae8,'12947b8e3175bcf85b55decd9e6f6174018958fcf9612bc61bf8d1c2ae73df02'],
  // External power removal.
  ['external-power-rise-while-active',0xaea,0xafe,'1dc131653fa813d91d8495bb48f0a0c2e960d13a59de89de5bed551d9d280f86'],
  ['external-power-change-while-active',0xb32,0xb62,'d9d51701c5e06b9c2e60638ec57394d1bc4a9e1c8be796b363743dda1a26ed58'],
  ['external-power-interrupt-mode',0xd40,0xd52,'4a8c610a2f81c3800cffd39683379751948f42a45df43fb6436ccff537962a0e'],
  ['interrupt-callback',0x378,0x3b8,'1cb9dde1efcf0152bf374432c23e376501363dcf83c160ec778ace8c6389e939'],
  ['timebase-extension',0x1174,0x1184,'ed4183351419be30568a213cce91c2fd478d05dd75b5156a87cd2d66cb439ace'],
  ['timebase-read',0x11a4,0x11ca,'586d006a84345220407a34faa26463eaac6cf66524cedf7c3c42731cf1fd1dbb'],
];

// Half-open linked IROM addresses.
export const ESP_REARM_ANCHORS = [
  ['cmd9-sender',0x40285e68,0x40285e97,'695e0396f7c894c4278119d37c90c63560a28c146f131dbca5d113e522909313'],
  ['cmd8-sender',0x40286274,0x402862a5,'e1333aafedd7529a4e01319dedc374c4249fdefe02edf1dcc48e40d3a1626866'],
  ['cmd3-sender',0x402864c4,0x40286552,'1bfd1dc1b12c3d94e8a9f6b805e4be0b6144ebdbc09cd3a5074bec20e4d673e7'],
  ['framing-retry-loop',0x40286411,0x40286438,'e50c7cd0df182a61c4071bf9ad9d5c8838cf31a42df2dc65a2dab964a70d4d43'],
  ['cmd3-from-settings',0x4027eec4,0x4027eeff,'1df48672c2d4b79726ad169e3820d1613619479a34bb1c4196d8c4824f762bfe'],
  ['cmd2-helper',0x4027ee20,0x4027ee77,'ce15d82023df5535a22bf26666fca8b8854fae8035059b7bc64b7f7a820154bf'],
  ['event-ack-and-timer',0x4027d782,0x4027d796,'af573a4e82ca4ea2254146202a7a5bcd863fb52af0ce1e197a1c9f1f0c598870'],
  ['event-counter-to-stm',0x4027d7a5,0x4027d7ba,'385dd2ec3c8337ee88142e08043858f18bad13f95d5b138163703e8039835e97'],
  ['delivery-mask',0x4028a425,0x4028a456,'2ad3985e8bdf843895b0e8f093f13faeb924715b842389ce7301d1ca784c243f'],
  ['delivered-schedules-rearm',0x4028a456,0x4028a498,'0667ddc993945035734142cd53c38bd95d5b16fe5cb02e568a4d4bdb876f48d2'],
  ['delivery-timeout-without-rearm',0x4028a498,0x4028a4b2,'71da1c86f56d7b4b1795e2c7ec9f87dc6a01320c5f9b8b4dfe804c253462c3d1'],
  ['rearm-callback',0x4028a4c8,0x4028a4f3,'3c9d36110bc7b8c005e78f002d4f19cdc76d6b69de26c4f7b6d5b4cda5424498'],
  ['rearm-then-shutdown-timer',0x4028a4f3,0x4028a52e,'7823032e0f26e82b49ff47b5c68537ed517b852c3e47e295dddfd00cb513103e'],
  ['shutdown-usb-gate',0x40280748,0x40280773,'0c38b5eafbfb6d29ce44ac815151ced7c9e060da8c80e20fb290651ad24ac151'],
  ['shutdown-blocks-button',0x40280776,0x402807a1,'dba49d06389118e1f2a67acb4c310d707b7516dbdfddde620ef665bfb9bc8bbd'],
  ['shutdown-timer-callback',0x402807a4,0x402807b3,'9a4e2e2475cc4b9b1504c3fe550ddcdeb466f0922d548f03384ffb0242802688'],
  ['shutdown-request',0x4025b390,0x4025b3e6,'90d41f656d87b43994339313e277fa09f76e5be352493ea346019bb937429b09'],
  ['shutdown-final-stop',0x4025b46d,0x4025b48e,'b020ef3b5b33241fd6483459f3c3782b1de966128c1dbeaa2d7a14e556f0cdd9'],
  ['disconnect-event-stop',0x402567a8,0x402567ea,'8a7e31e5250430a07efdc7f738bc8d4dbca1d13a0d7ab7aba292603c283f1990'],
  ['stm-init',0x402642c0,0x40264393,'2df5702f83d9e29eaebdad98ef7de3767be84aaf33e87b69d601050585c265e0'],
  ['app-init-params-after-first-poll',0x402751e1,0x4027522c,'63b55424ff53da76847ef85a2b8f43b414e93c2e75c2bdbab509990803cd3cf6'],
  ['reflash-reinit',0x40254e40,0x40254ece,'f55ea92d92d2dc13746296e91deb9ff83f4c7803a4884cb5cdc783fd090d0813'],
  ['poll-scheduler',0x4027ec34,0x4027ec79,'bccbae8a4e1140606ab9a7aba4405281a3d740768a25f2b211f296719cbeaf38'],
  ['poll-status-and-error-reset',0x402868fc,0x40286939,'16308e724c710ff728d9234cd8026b98dbd3d7fc2567af5eb8bdca6e27db64b5'],
  ['update-mode-drops-event',0x40286aa5,0x40286ad7,'5cc1f01f96bd36c96218fd51413bc966ce9dcc0210e4b84145b6cd75c81495c6'],
  ['connect-failure-shutdown',0x40286b91,0x40286bac,'f4ba045f6ef201be7319d4cdd3f87053c2e6339319e7eecdc0d07985d214866e'],
  ['settings-signal-params',0x402575a4,0x402575dd,'4abcf07e02eb38a370548b4f2d18fb734aa0e81338c115b0e15c918999ef9d7c'],
  ['update-keep-awake-first',0x4025779e,0x402577b9,'06c0bb916327e16e30cbb04e70618b432f58e4ecb915e2b0b7c95a047a8898f0'],
  ['update-keep-awake-renewal',0x402577f4,0x4025782b,'5229c57fa51f4422e37eea76469da7ac12b2c61269b2e3b659614d797f3bc38a'],
  ['data-ready-callback',0x40254ed0,0x40254ee4,'98de6323203b57f3a9d15d1b8d4256a6d5892f34c153dda24095a8c64f580380'],
  ['framing-resync',0x402863d3,0x402863ed,'438d5a5b43862dc2277cdc8a9bceea8f67eefee8a111568c26f1949573cd873b'],
  ['stm-reset-pulse',0x40286c10,0x40286c4d,'cd683266aa1259eb3670e27e62edd226a5ceec0081f8dfbc752ddfcda1f55864'],
  ['stm-updater-entry',0x40280cf0,0x40280d56,'ef25b6e84ebe8b1c556797f0a13987213ccf146ebedbc067221cad9443308046'],
  ['setup-mode-expiry',0x4025bef1,0x4025bf1a,'a74b92befd4c82039fc8540db42e82ba69292de30934faf21aa914eb5da4b923'],
  ['shutdown-final-return',0x4025b430,0x4025b46d,'c06e4fe93b0e98470b5bb9f75bb4e6c175f74f5af70d09b44967c0f045c53d57'],
  ['cmd7-read-sender',0x40285ebc,0x40285f3a,'0d2768f60ebbc76b6339316d8fb03c13268518e51a08e9cfdfcfb26c433c5b7f'],
  ['cmd7-write-sender',0x40286558,0x402865f7,'0bca1eb014f4ac83890d4ee5d7e1b503a8647545bac2ccb6d4a12be9a2474cc4'],
  ['event-counter-restore',0x40264376,0x40264381,'66a22189062338f5660cce22afedce0eda1f1a90577d6e79d236e0b4a72fc6db'],
  ['event-counter-factory-reset',0x40256ac0,0x40256adf,'f66c8ef627adc1734d7a0e81206414e240dc57eabce8ea149e994c9d7007eb2d'],
  ['factory-reset-callback',0x4027f779,0x4027f785,'5dcca70a954f1550e157d99e54b85777bc1974c63ba4c1e70daef76806813111'],
  ['powerup-reason-rewrite',0x40286975,0x402869b9,'bdbccee1f52009e56655bc4c3297ae7067411900e314597ae84d1a63dcf25066'],
  ['reasons-accumulate',0x402869b9,0x402869f1,'2d2d7a954244e706eac1c768ae167930ce0a5159c392d5cd5271ea05c8fdee71'],
  ['reason-printer',0x40264cf8,0x40264dee,'18247f1150ee3819d600c16b13ec82ca6876967508b7c4a7aac0fbad8f362e45'],
  ['status-serializer-reasons',0x402576b3,0x40257720,'16f1a70d4bd525342e05b199c904a7bd8b8194d84f35e693ccfa29a832a76c83'],
  ['sleep-allowed-check',0x4025bea4,0x4025bf2f,'90c6a83964c962267113b53593d540d7dcf46410741500c35c10e8d2e6116f47'],
  ['inactivity-timer-start',0x40258d7e,0x40258da7,'7b0596b6de2ca9646e83798d9352ec79ca89fe446f47f33093a13014192ab261'],
  ['inactivity-timer-callback',0x402807c0,0x40280869,'07731f276fd5e7c2cfd945af38e84e0639ee5f80728f5391ed2e390396ff34ac'],
  ['poll-shutdown-conditions',0x40286ad7,0x40286b63,'1cff4a64de1ecbe1b03612f406ccf54c2b7dfbf0dda69e15b853e636e66eba05'],
  ['poll-connect-failure-check',0x40286b65,0x40286b91,'a29bf86d3421218c05f74a9b69d1e218bfacf5a61a6d3ebc43434166811ec344'],
];

// Complete direct CALL0 sites per target; any extra or missing site fails.
export const ESP_CALLERS = [
  ['framing', 0x402862b4, [0x40285e78,0x40285f09,0x40285f92,0x4028607e,0x402860b8,0x4028613f,
    0x40286284,0x402864af,0x40286527,0x402865a7]],
  ['CMD8 sender', 0x40286274, [0x4028a4d8]],
  ['CMD9 sender', 0x40285e68, [0x40280792]],
  ['CMD3 sender', 0x402864c4, [0x4027eeef]],
  ['CMD3 settings wrapper', 0x4027eec4, [0x40254e94,0x402575da,0x40275224,0x40286b97]],
  ['CMD4 sender', 0x40286110, [0x402567de,0x402577aa,0x4025781e,0x4025b482]],
  ['CMD7 read sender', 0x40285ebc, [0x4026437c,0x40286984]],
  ['CMD7 write sender', 0x40286558, [0x40256ad5,0x4027d7b4,0x4028078f]],
  ['CMD5 sender', 0x40286094, [0x40254e5b,0x4026430d,0x40264b0d]],
  ['sleep-allowed check', 0x4025bea4, [0x402574d1,0x4025762d,0x4025765c,0x402585e0,0x4028082d,0x40286aa8,0x40286ad7,0x4028a4fc]],
  ['shutdown helper', 0x40280748, [0x4025762a,0x40257677,0x402585e5,0x4027d623,0x402807a9,0x40280839,0x40286b9d]],
];

// [L32R site, literal address, value]: callbacks reached through timers or a registered handler.
export const ESP_LITERALS = [
  [0x4027d787, 0x4027d68c, 0x4028a3ec], // event -> repeating delivery timer
  [0x4028a472, 0x4028a3e8, 0x4028a4c8], // delivered -> one-shot CMD8 callback
  [0x4028a513, 0x4028a4c4, 0x402807a4], // CMD8 callback -> shutdown timer
  [0x4027ec56, 0x4027ec30, 0x402868c0], // status poll timer
  [0x40264376, 0x40256abc, 0x3ffee074], // backup register 1 -> event counter
  [0x402752b9, 0x40275164, 0x40256ac0], // factory-reset callback clears the counter
  [0x402576c5, 0x40256f7c, 0x40264cf8], // status act_reasons printer
  [0x40258d8f, 0x40258d38, 0x402807c0], // 1 s repeating inactivity timer
  [0x402807d8, 0x40254394, 0x3ffe8b7c], // inactivity state, counter at +4
  [0x402642ef, 0x402642ac, 0x40254ed0], // data-ready handler
];
const ESP_LOGS = [[0x40286270, 'BTN press ack'], [0x40285e64, 'blocked button processing'],
  [0x40280740, 'usb on - no shutdown']];

// Mask, API name and the literal that names it, in output order.
export const ACT_REASONS = [[0x04, 'battery', 0x40264cd8], [0x01, 'button', 0x40264ce4], [0x10, 'periodic', 0x40264ce8],
  [0x20, 'poweron', 0x40264cec], [0x08, 'sensor', 0x40264cf0], [0x40, 'ext_power', 0x40264cf4]];

// Every aligned word that can load the state base; all users were reviewed for +0x40/+0x41.
export const STATE_LITERALS = [0x36c,0x3dc,0x400,0x41c,0x460,0x480,0x578,0x61c,0x774,0x85c,0x8b0,0xa00,0xc34];

// Complete Thumb BL sites: the only deadline reloads and lifecycle starts.
export const STM_CALLERS = [
  ['deadline setter', 0x468, [0x56e, 0x60e]],
  ['lifecycle start', 0x57c, [0x68c, 0x7bc, 0xae4, 0xbc8, 0xbce, 0xc18]],
  ['lifecycle stop', 0x86c, [0x9e4, 0xb72]],
];

const sha = data => createHash('sha256').update(data).digest('hex');
const hex = n => '0x' + n.toString(16).toUpperCase();
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function alignedWords(image, value) {
  const found = [];
  for (let at = 0; at + 4 <= image.length; at += 4) if (image.readUInt32LE(at) === value) found.push(at);
  return found;
}

// Scans every byte position, because Xtensa code is not aligned. Indirect calls are not covered.
export function directCallers(image, target, segments = [[0, IROM_BYTES, IROM], [IROM_BYTES, image.length, IRAM]]) {
  const found = [];
  for (const [start, end, base] of segments)
    for (let at = start; at + 3 <= end; at++) {
      if ((image[at] & 0x3f) !== 5) continue;
      const pc = base + at - start;
      if (call0Target(image.subarray(at, at + 3), pc) === target) found.push(pc);
    }
  return found;
}

// Thumb BL (T1) scan at every halfword; data that looks like a call is reported too.
export function thumbCallers(image, target) {
  const found = [];
  for (let at = 0; at + 4 <= image.length; at += 2) {
    const high = image.readUInt16LE(at), low = image.readUInt16LE(at + 2);
    if ((high & 0xf800) !== 0xf000 || (low & 0xd000) !== 0xd000) continue;
    const sign = high >> 10 & 1;
    const i1 = ~((low >> 13 & 1) ^ sign) & 1, i2 = ~((low >> 11 & 1) ^ sign) & 1;
    const offset = (sign ? -0x1000000 : 0) + i1 * 0x800000 + i2 * 0x400000 + (high & 0x3ff) * 0x1000 + (low & 0x7ff) * 2;
    if (at + 4 + offset === target) found.push(at);
  }
  return found;
}

export function audit(stm, esp) {
  if (!Buffer.isBuffer(stm) || stm.length !== 18592 || sha(stm) !== STM_SHA256)
    throw new Error('Unexpected STM32 image: exact factory RC image required');
  if (!Buffer.isBuffer(esp) || esp.length !== 571408 || sha(esp) !== ESP_SHA256)
    throw new Error('Unexpected ESP image: exact stock RC image required');
  const stmRanges = verifyRanges(stm, STM_REARM_ANCHORS);
  const espRanges = verifyRanges(esp, ESP_REARM_ANCHORS.map(([label, start, end, digest]) =>
    [label, start - IROM, end - IROM, digest]));
  if (!same(alignedWords(stm, STATE), STATE_LITERALS)) throw new Error('State-base literal set disagrees');
  if (stm.readUInt32LE(0x4704 + 8 * 4) !== 0x08001376 || stm.readUInt32LE(0x4704 + 9 * 4) !== 0x080013ea)
    throw new Error('CMD8/CMD9 dispatch entries disagree');
  for (const [label, target, callers] of STM_CALLERS)
    if (!same(thumbCallers(stm, target), callers)) throw new Error('Thumb caller set disagrees: ' + label);
  for (const [label, target, callers] of ESP_CALLERS) {
    if (!same(directCallers(esp, target), callers)) throw new Error('Direct caller set disagrees: ' + label);
    if (label.endsWith('sender') && alignedWords(esp, target).length) throw new Error('Unexpected pointer to ' + label);
  }
  for (const [pc, literal, value] of ESP_LITERALS)
    if (l32rAddress(esp.subarray(pc - IROM, pc - IROM + 3), pc) !== literal ||
        esp.readUInt32LE(literal - IROM) !== value) throw new Error('Callback literal disagrees at ' + hex(pc));
  for (const [literal, text] of [...ESP_LOGS, ...ACT_REASONS.map(([, name, literal]) => [literal, name])]) {
    const at = esp.readUInt32LE(literal - IROM) - IROM;
    if (at < 0 || esp.toString('latin1', at, at + text.length + 1) !== text + '\0') throw new Error('Log label disagrees: ' + text);
  }
  return {
    images: {stm: STM_SHA256, esp: ESP_SHA256},
    verified: {stmRanges, espRanges, callerSets: ESP_CALLERS.length, callbackLiterals: ESP_LITERALS.length},
    gate: {
      armedFlag: 'state+0x40', blockedFlag: 'state+0x41', check: '0x628-0x63E', scope: 'PC15 only; PB3 and PB6 are not gated',
      disarmedAt: '0x6B4 when any PC15 event is finalized',
      armedAt: {boot: '0xAA4', cmd8: '0x566', sleepEntry: '0x970'},
      blockedAt: '0x534 (CMD9)', unblockedAt: {teardown: '0x874', boot: 'memset at 0xA36'},
      cmd2ClearRearms: false, cmd8Unblocks: false, teardownAloneRearms: false,
    },
    thresholds: {writers: ['CMD3 at 0x51C/0x522', 'boot memset at 0xA36'],
      sleep: 'PWR_CR bits 0-1 cleared, bit 0 set: Stop, not Standby', survivesSleep: 'follows from Stop RAM retention; not measured'},
    stockHost: {
      cmd8: 'one path: event, CMD2 clear, delivery confirmed, 1000 ms timer, CMD8, CMD2 without clear',
      cmd8DependsOnDelivery: true,
      cmd9: 'one path: non-USB shutdown helper, after CMD2 and an RTC register write, before the final CMD4(0)',
      cmd3: ['app init after the first poll', 'after STM32 reflash', 'settings signal bit 2', 'connection-failure shutdown'],
      cmd3AfterCommsErrorReset: 'no direct call found',
    },
    wire: {frame: '99 cmd len payload checksum; the preceding AA is ignored', maxPayload: 21, checksum: 'inverted XOR of cmd, len, payload',
      handlersCheckLength: false, interByteTimeout: false, recovery: 'at most 24 filler bytes, or link start',
      unsafeLengths: '0xFD/0xFE wrap the bound and overrun the receive buffer'},
    outputs: {PA1: 'high at boot and link start, low at teardown', lowWhileActive: ['PA2', 'PA15', 'PB0'],
      highInSleep: ['PA2', 'PA15', 'PB0'], espSupplyControlVerified: false},
    keepAwake: {defaultValue: 180, ticksPerUnit: 272, clock: 'LSI/128', stockRenewsInNormalOperation: false,
      stockRenewsDuringUpdate: '360 when more than 240 s since the last request', readback: false},
    backupRegisters: {command: 7, request: 'len 5: register | 0x80 for write, then uint32 big-endian (zero for read)',
      response: 'uint32 big-endian read back, then checksum', highestRegister: 4,
      uses: {0: 'ESP shutdown marker 0xF0F1F2F3', 1: 'event counter', 4: 'STM32 reasons with marker 0xA5A5A5xx'},
      bootReasonAfterReset: 'saved reasons if the marker is valid, otherwise 0x20',
      retentionVerified: false},
    externalPowerRemoval: {
      stm: 'PB6 change while active updates status bit 0 and the cache only; no deadline reload, no start',
      deadlineReloads: ['CMD4 at 0x56E', 'link start at 0x60E'], pb6Interrupt: 'rising edge only',
      esp: '1 s timer from boot; from its 51st tick it shuts down as soon as sleep is allowed',
      sleepAllowed: 'no external power, no update; with reasons 0x20 or 0x80 only after 165 s uptime',
      observed63sExplained: false},
    limitations: ['static review; no live timing or physical button mapping',
      'direct calls and aligned pointers only; computed indirect calls are not excluded'],
    deviceAccessed: false,
  };
}

// Nominal seconds from external power removal to the first stop, for an ESP boot and STM32 link
// start at the same time and no other events. Excludes poll, shutdown and client delays.
export function nominalStopAfterUnplug({unplugUptime, reasons}) {
  if (!Number.isFinite(unplugUptime) || unplugUptime < 0 || !uint(reasons, 0xff)) throw new TypeError('Expected uptime and reason byte');
  const espUptime = reasons & 0xa0 ? 165 : 51, stmUptime = 180 * 272 / 289;
  return Math.max(0, Math.min(espUptime, stmUptime) - unplugUptime);
}

export function actReasons(mask) {
  if (!uint(mask, 0xff)) throw new TypeError('Expected reason byte');
  return ACT_REASONS.filter(([bit]) => mask & bit).map(([, name]) => name);
}

// Reason byte after an MCU reset, from backup register 4.
export function bootReason(saved) {
  if (!uint(saved, 0xffffffff)) throw new TypeError('Expected uint32');
  return (saved & 0xffffff00) >>> 0 === 0xa5a5a500 ? saved & 0xff : 0x20;
}

// Pure review model of the PC15 gate. Ticks are nonzero uint32 values; link assumed active.
const nominal = delta => Math.floor((Math.imul(delta, 1000) >>> 0) / 289);
const uint = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

export function bootGate() {
  return {armed: true, blocked: false, pressStart: 0, releasedAt: 0, count: 0, status: 0, windowMs: 0, longMs: 0};
}

export function applyGate(state, op, {windowMs, longMs} = {}) {
  switch (op) {
    case 'boot': return bootGate();
    case 'cmd2-clear': return {...state, status: state.status & 1};
    case 'cmd3':
      if (!uint(windowMs, 0xffff) || !uint(longMs, 0xffff)) throw new TypeError('Expected uint16 thresholds');
      return {...state, windowMs, longMs};
    case 'cmd8': return {...state, armed: true};
    case 'cmd9': return {...state, blocked: true};
    case 'teardown': return {...state, blocked: false, pressStart: 0};
    case 'sleep': return {...state, armed: true, blocked: false, pressStart: 0};
    default: throw new TypeError('Unknown gate operation');
  }
}

export function pollGate(state, {low, tick}) {
  if (typeof low !== 'boolean' || !uint(tick, 0xffffffff) || tick === 0) throw new TypeError('Expected boolean level and nonzero uint32 tick');
  const next = {...state};
  if (next.blocked || !next.armed) return next;
  const finalize = flag => Object.assign(next, {status: next.status | flag, armed: false, releasedAt: 0, count: 0});
  if (low && next.pressStart === 0) return Object.assign(next, {pressStart: tick});
  if (!low && next.pressStart !== 0) {
    const duration = nominal(tick - next.pressStart);
    Object.assign(next, {count: next.count + 1, releasedAt: tick, pressStart: 0});
    if (duration > next.longMs) return finalize(2);
  }
  // Also reached while a later press is still held: pressStart then survives finalization.
  if (next.releasedAt !== 0 && nominal(tick - next.releasedAt) > next.windowMs && next.count > 0)
    return finalize(next.count === 1 ? 4 : next.count === 2 ? 8 : 16);
  return next;
}

// Pure review model of the STM32 receive parser for CMD2, CMD3, CMD4 and CMD8 only.
export const xorChecksum = bytes => bytes.reduce((sum, byte) => sum ^ byte, 0xff);

function handle(frame) {
  const word = at => frame[at] << 8 | frame[at + 1];
  switch (frame[0]) {
    case 2: return frame.slice(2, 5).some(mode => mode > 6) ? null :
      {request: {cmd: 2, modes: frame.slice(2, 5), control: frame[5]}, response: []};
    case 3: return {request: {cmd: 3, period: word(2), windowMs: word(4), longMs: word(6)}, response: []};
    case 4: return {request: {cmd: 4, value: word(2)}, response: [frame[2], frame[3], xorChecksum([frame[2], frame[3]])]};
    case 8: return {request: {cmd: 8}, response: []};
    default:
      if (frame[0] === 0 || frame[0] > 9) return null;
      throw new RangeError('Command not modelled');
  }
}

// replies are logical parser outputs; the SPI register adds an unmodelled byte delay.
export function feedParser(bytes) {
  let state = 'idle', frame = [], index = 0, total = 2, response = [];
  const replies = [], requests = [];
  const finish = reply => { state = 'idle'; return reply; };
  const accept = byte => {
    if (state === 'idle') {
      if (byte === 0x99) { state = 'receive'; frame = Array(24).fill(0); index = 0; total = 2; }
      return 0xaa;
    }
    if (state === 'respond') {
      const reply = response.shift();
      if (!response.length) state = 'idle';
      return reply;
    }
    frame[index++] = byte;
    if (index === 2) {
      total = (byte + 3) & 0xff;
      if (total > 24) return finish(0x1f);
      if (total < 2) throw new RangeError('Length wraps the bound: receive buffer overrun');
    }
    if (index !== total) return 0xaa;
    if (xorChecksum(frame.slice(0, total - 1)) !== byte) return finish(0x1f);
    const result = handle(frame);
    if (!result) return finish(0x1f);
    requests.push(result.request);
    response = result.response;
    state = response.length ? 'respond' : 'idle';
    return 0x79;
  };
  for (const byte of bytes) {
    if (!uint(byte, 0xff)) throw new TypeError('Expected bytes');
    replies.push(accept(byte));
  }
  return {state, replies, requests};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node stm32_rearm_audit.mjs PRIVATE_LOCAL_SENSOR_BTN_BIN PRIVATE_LOCAL_ESP_BIN');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2]), readFileSync(process.argv[3])), null, 2));
  } catch (error) {
    console.error('STOP:', error.message);
    process.exitCode = 2;
  }
}

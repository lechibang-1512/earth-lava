# FiiO Snowsky Echo Mini (`HIFIEC`) Firmware & Hardware Bible

This document consolidates all reverse-engineering, community research, official changelogs, hardware maps, and binary modification references for the **FiiO Snowsky Echo Mini** (specifically the **8GB `HIFIEC` hardware revision** running **V3.9.0 / `HIFIEC39.IMG`**).

Also included in this `docs/` folder:
* [`OPUS_AND_RKNANO_REPORT.md`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/docs/OPUS_AND_RKNANO_REPORT.md) — Full deep-dive reverse-engineering report on the RKnano dual-core architecture, 82 overlays, hardware mailbox IPC, clock trees, and `libopus` / 16-bit `Tremor` Ogg Vorbis binary patches (`berettavexee/echo-mini-opus`).

---

## 1. Hardware Architecture & Lineup Comparison

### 1.1 Internal Hardware (Echo Mini 8GB `HIFIEC`)
* **SoC:** **Rockchip RKnanoD / RKnanoC** (`USB VID:PID 071b:3203` in MSC mode; `2207:262d` in MaskROM/Loader mode, chip ID `C262`).
  * **Core A (System / UI Core / AP):** ARM Cortex-M3 (Thumb-2 LE). Runs resident code and UI/system overlays from SRAM (`0x03000000–0x03090000`, 576 KB). Main stack at `0x03000000–0x03004000`. Mask ROM + HAL API in silicon at `0x02FE0000–0x02FFFFFF`.
  * **Core B (Audio / DSP Core / BB):** ARM Cortex-M3 (Thumb-2 LE) with hardware FLAC accelerator. Runs codec decoder overlays (`73–82`) from `HIGHRAM0` (`0x01000000–0x01020000`, mapped at `0x00000000` on Core B) with data/stack at `0x01020000–0x01060000` (256 KB).
  * **Inter-Core Mailbox (`0x40110000`):** Core B has no direct filesystem access; it issues `HifiFileSeek` (`0x69`), `HifiFileRead` (`0x6B`), `HifiFileWrite` (`0x6D`), and `HifiFileClose` (`0x73`) over hardware mailbox IRQs (`0x1A` control, `0x1B` file server) to Core A (`ISR 0x03087AEC`).
* **DAC / Amp:** **2× Cirrus Logic CS43131**
  * **3.5mm Single-Ended:** 100 mW @ 32Ω
  * **4.4mm Balanced:** 250 mW @ 32Ω
* **Display:** 1.99-inch IPS LCD (`320×170` RGB565 Big-Endian), 10 kHz PWM LED Backlight (`PWM channel 0`).
* **Internal Flash (8GB Model vs. 512MB Model):**
  * **8GB Model (`HIFIECxx.IMG`):** Samsung `7,456 MB` NAND flash. Firmware partition ceiling is **62 MB** (`LBA 0..65535` for stock 32 MiB image), leaving ~7.3 GB for user FAT32 storage (`/dev/sdb1`, label `ECHO MINI`).
  * **512MB Model (`MINIVxx.IMG`):** Cut-down flash chip used in newer budget batches; incompatible with `HIFIEC` custom firmwares (`RECHO`, `ReChord`, `echo-mini-opus`) and expanded 11-theme packs.

### 1.2 Snowsky Lineup Comparison
| Feature | **Snowsky Echo Mini (8GB)** | **Snowsky Echo (Standard)** | **Snowsky Disc** |
| :--- | :--- | :--- | :--- |
| **Firmware Prefix** | `HIFIECxx.IMG` | `ECHOVxxx.IMG` | Linux OTA / Ingenic |
| **SoC / OS** | Rockchip RKnanoD (RTOS) | Rockchip RKnanoD (RTOS) | **Ingenic X2000 (1.5 GHz Linux)** |
| **DAC** | **2× CS43131** | **2× CS43198** | **2× CS43131** |
| **Output Power (32Ω)** | 100 mW SE / 250 mW Bal | 120 mW SE / 260 mW Bal | 125 mW SE / 280 mW Bal (+ SPDIF) |
| **Display** | 1.99" IPS (`320×170`, 5 buttons) | 2.39" IPS (`480×222`) | 1.8" Circular Touch (`360×360`) |
| **Wireless** | BT 5.3 (SBC transmit only) | BT 5.3 (SBC transmit only) | **BT 5.4 (LDAC) + Wi-Fi (AirPlay/Roon)** |
| **Internal Storage** | **8 GB NAND** | None / System only | None (requires microSD) |
| **Max MicroSD / Limit** | 256 GB (8,192 track DB cap) | 256 GB (8,192 track DB cap) | **2 TB** (No 8,192 track cap) |

---

## 2. `HIFIEC39.IMG` Binary Layout & Partition Map

Total file size of stock V3.9.0 (`HIFIEC39.IMG`): **`33,554,436` bytes (`0x2000004` = 32 MiB + 4-byte CRC32)**.

### 2.1 Outer Header (`0x000–0x1FF`)
| Offset | Size | Value in V3.9.0 | Description |
| :--- | :--- | :--- | :--- |
| `0x000` | 4 B | `0x08242026` | BCD Build Date (`0xMMDDYYYY` — compared between `fw1` and `fw2`). |
| `0x010` | 16 B | `"Rockchip"` | Manufacturer signature. |
| `0x030` | 16 B | `"RKnano SDK 1.0"` | SDK version string. |
| `0x078` | 4 B | `0x00187E14` | **`SMALL_BASE`** (12×12 Unicode bitmap font base, stride = 32 B). |
| `0x080` | 8 B | `off=0x389A1A, sz=0x211C06` | **Partition 2 (`part_2_firmware_b`):** Contains `LARGE_BASE` (`0x42A81A`, 16×16 CJK font, stride = 33 B) and `LOOKUP_TABLE` (`0x080000`). |
| `0x0C8` | 12 B | `flag=1, off=0x59B620, sz=0x1CA34A` | **Partition 3:** Secondary system resources. |
| `0x0F4` | 12 B | `flag=1, off=0x76596A, sz=0x2573A8` | **Partition 4 (`StrTbl`):** Multi-Language UTF-16LE UI String Table (21 languages × 453 records × 258 bytes). |
| `0x148` | 12 B | `flag=1, off=0x9BCD12, sz=0x16069E8` | **Partition 5 (`ROCK26IMAGERES`):** 1,616 RGB565 bitmaps & metadata table (`0x1F98C98`). |
| `0x1F4` | 4 B | `0x01FC4000` | **`fw_end`:** Offset where the 512-byte mirror copy of `0x000–0x1FF` is stored. |
| `0x1F8` | 8 B | `"RKnanoFW"` | Bootloader magic signature. |
| `0x1FC4000` | 512 B | Mirror of `0x000–0x1FF` | Verified by `Overlay 1` (`sub_0307b03c`). Must match `0x000–0x1FF` if header is edited! |
| `0x2000000` | 4 B | `0x5DE004A2` (stock) | **Rockchip CRC32 Trailer:** Non-reflected `poly=0x04C10DB7, init=0, xorOut=0` over `IMG[:-4]`, stored Little-Endian. |

### 2.2 Code Sections & Overlays (`0x200–0x9BCD12`)
* **`0x200–0x57820` (`fw1` Resident AP Code & Scatter Table):**
  * `0x208–0x7B8`: 91 × 16-byte scatter-load entries mapping file offsets to SRAM (`0x03000000–0x03090000`).
  * Resident code (`file 0x0297CC` → `RAM 0x03050000`).
  * Resident data (`file 0x0556A4` → `RAM`): Contains **Backlight PWM table** (`0x556A4`), **Screen Timeout table** (`0x556AA`), **Screensaver Timeout table** (`0x556B8`), and **Battery Voltage Curve** (`0x556CC`).
* **`0x57820–0x81A14` (`sec2` Bootloader Validator & Overlay Table):**
  * At `0x076714`: **82-entry Overlay Table** (`112 bytes` per entry: 16-char ASCII name, flash offset, RAM load address, code/data/BSS sizes).
  * **Core A System/UI Overlays:** `1` (FW Update), `10–12` (USB MSC), `23` (Dormant FM Radio), `31` (Media Library), `33` (Audio Control), `34` (Codec Sniffer), `38` (ID3/Tag Parser), `39` (File Browser), `40` (Main UI), `63` (Dormant WAV Recorder).
  * **Core A Codec Servers:** `42` (MP3), `43–44` (WMA), `51` (AAC), `52` (WAV), `53` (OGG), `54` (FLAC), `55` (ALAC), `56` (APE), `57` (DFF), `58` (DSF).
  * **Core B Audio Decoders (loaded at `0x01000000`):** `73` (MP3), `74` (WMA → replaceable with `libopus`), `75` (AAC), `76` (WAV), `77` (OGG Vorbis `Tremor`), `78` (FLAC), `79` (ALAC), `80` (APE), `81` (DFF), `82` (DSF).

### 2.3 Hardware Power, PWM & Timeout Tables (`0x556A4–0x556DF`)
Disassembled at `RAM 0x03065CF0` (`file 0x03F4BC`):
```arm
0x03065cf0: ldr   r1, [pc, #396]   ; -> table at file 0x556A4
0x03065cf2: movw  r2, #10000       ; 10 kHz PWM carrier frequency
0x03065cf6: ldrb  r1, [r1, r0]     ; r1 = inverted duty % for brightness index r0
0x03065cf8: movs  r0, #0           ; PWM channel 0 (LCD backlight)
0x03065cfa: b.w   0x03061d0c       ; PWM_SetDuty(ch=0, duty=r1, freq=10000)
```
* **`0x556A4` (`u8[6]` — LCD Backlight Inverted PWM Duty %):**
  * Stock values: `[85, 70, 45, 35, 20, 95]` (Brightness 1–5 = `15%, 30%, 55%, 65%, 80%` active power; slot 5 `95` = `5%` dim state).
* **`0x556AA` (`u16[7]` — Screen Timeout in Seconds):**
  * Stock values: `[15, 30, 60, 180, 300, 1800, 0]` (`15s, 30s, 1m, 3m, 5m, 30m, Always On`).
* **`0x556B8` (`u16[8]` — Clock Screensaver Timeout in Seconds):**
  * Stock values: `[0, 15, 30, 60, 180, 300, 1800, 65535]` (`Disabled, 15s, 30s, 1m, 3m, 5m, 30m, Always On`).
* **`0x556CC` (`u16[5]` — Discharging Battery Bar Thresholds in mV):**
  * Stock values: `[3450, 3480, 3550, 3650, 3830]` (`3.45V` to `3.83V`).
* **`0x556D6` (`u16[5]` — Charging Battery Bar Thresholds in mV):**
  * Stock values: `[3510, 3570, 3637, 3764, 3906]` (`3.51V` to `3.906V`).

---

## 3. Official Firmware Changelog History (V1.8.0 – V3.9.0)

* **V1.8.0:** Added UI theme switching and playback stability fixes.
* **V2.4.0 (Aug 2025):** Added **USB DAC mode** (16-bit/48kHz UAC 1.0 bridge), **Folder Skip** navigation, and CS43131 **DRE (Dynamic Range Enhancement)** optimization to eliminate clicks.
* **V2.8.0 (Dec 2025):** Added **`.lrc` Lyrics Display toggle**, **L/R Channel Balance**, and faster list scrolling.
* **V3.0.0 (Dec 2025):** Added **Long-Press `Menu` button** on Now Playing screen to toggle Favorites, **fast-forward/rewind with screen off**, and renamed "Playlist" to "Media Library".
* **V3.1.0 (Jan 2026):** Added **Genre Category Playback** and Sleep Timer fixes.
* **V3.2.0:** Smoothed low-volume steps at **Volume Levels 4 & 5**; fixed track-skipping glitch on click.
* **V3.3.0:** Added ID3 tag display for `.dsf` DSD files; fixed Media Library refresh wiping Favorites.
* **V3.4.0:** Added customizable physical **Button Modes**; recalibrated battery voltage curve.
* **V3.5.0:** Added **Disc/CD Number sorting** (`CD# → Track# → Filename`); fixed Favorites resume position.
* **V3.6.0:** Fixed `.m4a` (AAC/ALAC) album track sorting and Favorites menu freezes.
* **V3.7.0:** Added **Button Mode C** (single/double-click `+`/`-` for volume, long-press to skip tracks); changed Previous button so pressing after 3s rewinds to `0:00` (within 3s jumps to previous track); faster DB scanning.
* **V3.8.0:** Fixed OGG Previous-track `"Format Not Supported!"` bug; fixed APE ID3 tags.
* **V3.9.0 (Aug/Sep 2026):** Fixed Favorites addition bug, improved ID3 tag parser stability, and unified 8GB (`HIFIEC39.IMG`) + 512MB (`MINIV390.IMG`) release package.

---

## 4. Open-Source Ecosystem, Custom Firmwares & Modding Tools

### 4.1 Custom Firmwares & Binary Codec Patches (8GB `HIFIEC` Only)
1. **[`berettavexee/echo-mini-opus`](https://github.com/berettavexee/echo-mini-opus)** *(Full report in [`OPUS_AND_RKNANO_REPORT.md`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/docs/OPUS_AND_RKNANO_REPORT.md))*
   * Replaces the WMA decoder (`Overlay 74` / `Server 43`) in V3.9.0 with **`libopus`** for native `.opus` playback (with seeking, Vorbis tags, cover art, and `"OPUS"` badge).
   * Replaces FiiO's 7-bit `_LOW_ACCURACY_` Ogg Vorbis `Tremor` build (`Overlay 77`) with a **full 16-bit precision `Tremor` decoder** while lowering Core B's clock during Ogg playback from **400–480 MHz down to 300 MHz**.
2. **[`RECHO` (`recho.atzkey.workers.dev`)](https://recho.atzkey.workers.dev/)**
   * Clean-room custom firmware (`HIFIEC90.IMG`, 5.2 MB) written from scratch for the 8GB Echo Mini.
   * Features **~1-second instant boot**, **true Gapless Playback** (FLAC/WAV/MP3), hardware FLAC decoding on Core B, natural folder browsing without a 8,192-track tag database scan, 1 dB volume steps, and `RECHO.CFG` plain-text config.
3. **[`brnomt/ReChord`](https://github.com/brnomt/ReChord)**
   * Open-source firmware built on the Rockchip RKnanoD SDK v1.3 (`xinghuaman/RKNanoD_MP3_V1.3_20161102`) implementing gapless playback over shared SRAM rings and open-source `rechord_dsp.c` EQ.

### 4.2 Theme, Resource & String Editors
* **Ocean Flame (This Repository — [`unitreign/ocean-flame`](https://github.com/unitreign/ocean-flame)):**
  * Web UI (`bun run dev` at `http://127.0.0.1:5173/`) + CLI ([`scripts/cli.ts`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/scripts/cli.ts)).
  * Enhanced in this workspace with:
    * Unaligned 2-byte `ROCK26IMAGERES` metadata discovery ([`metadata.ts`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/src/lib/rse/utils/metadata.ts)) for V3.9.0 (`0x1F98C98`).
    * Partition 4 (`StrTbl`) Multi-Language UTF-16LE String Extractor & 143-entry English Localization Fixer ([`string-extractor.ts`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/src/lib/rse/extractors/string-extractor.ts)).
    * Rockchip `0x04C10DB7` CRC32 trailer calculator ([`crc.ts`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/src/lib/rse/utils/crc.ts)).
* **[`BlackVllad/Echo-Mini-Customizer`](https://github.com/BlackVllad/Echo-Mini-Customizer):**
  * Supports code-cave expansion from 5 themes to **11 themes (`A–K`)** and per-theme boot/charging animations.
* **[`Losses/flame-ocean-docs`](https://github.com/Losses/flame-ocean-docs):**
  * Reference documentation for V8 font encoding (`×33` stride + `0x080000` lookup table) and ARM Thumb-2 color patching.

---

## 5. Known Hardware Quirks, Limits & Unbrick Procedure

### 5.1 File Format & Library Rules
* **8,192-Track Media Library Ceiling:** The internal tag database uses a 13-bit index (max 8,192 tracks in *All Songs / Artists / Albums / Genres*). Files beyond 8,192 are still playable via **Folders (File Browser)**.
* **FLAC Block Size `<= 4608`:** Core B's hardware FLAC accelerator requires standard block sizes (`<= 4608`). Files encoded with `8192` or `16384` block sizes will fail to play unless re-encoded (`flac --blocksize=4096`).
* **Album Art (`<= 500×500` Baseline JPEG Only):** The hardware/software JPEG decoder does **not** support Progressive JPEGs or huge PNGs. Keep embedded cover art at `300×300` to `500×500` Baseline JPEG.

### 5.2 Failsafe Hardware Unbrick Procedure (Rockchip MaskROM / Loader Mode)
If a custom firmware or bad flash ever prevents the Echo Mini from booting:
1. Press the **RST pinhole** on the side/back with a paperclip to cut power completely *(do not touch the Power button)*.
2. **Hold down ALL physical buttons EXCEPT Power** (`+`, `-`, `Play`, `Menu`, `Back`).
3. While holding those 5 buttons, plug the USB-C cable into your Fedora Linux PC.
4. Verify in terminal with `lsusb`: you will see **`ID 2207:262d Fuzhou Rockchip Electronics Company`** (the screen stays black).
5. Flash your clean backup [`/run/media/banglc/work/HIFIEC39.IMG`](file:///run/media/banglc/work/HIFIEC39.IMG) using `rkdeveloptool` (or see [`Zerocchi/fiio-echo-mini-soft-brick-recovery`](https://github.com/Zerocchi/fiio-echo-mini-soft-brick-recovery)).


---

## 6. Stock V3.9.0 Firmware Bugs & Exact Binary Patches (`BlackVllad/Echo-Mini-Customizer`)

### 6.1 `BUG-002`: Swapped Theme D (*Sky Blue*) & Theme E (*Retro Gold*) Resource Dispatch
In stock V1.8.0 through V3.9.0 (`0x03DFA2–0x03DFDA` in `HIFIEC39.IMG`), FiiO's ARM Thumb-2 theme dispatcher checks `theme_index == 4` (Theme E) **before** `theme_index == 3` (Theme D), but adds `3 × 310` (`930`, which is Block D `D_*`) to Theme E and `4 × 310` (`1240`, which is Block E `E_*`) to Theme D:

| File Offset | Stock Bytes | Thumb-2 Disassembly | Effect / Bug |
| :--- | :--- | :--- | :--- |
| `0x03DFA2` | `43 28` | `CMP R0, #0x43` | Shared resource threshold (`67` shared boot/charge/shutdown bitmaps) |
| `0x03DFA4` | `18 D3` | `BCC.N 0x3DFD8` | Skip theme offset if `R0 < 67` |
| `0x03DFA6` | `F0 4A` | `LDR R2, [PC, #0x3C0]` | Load `settings_ptr` (`0x0301D158`) |
| `0x03DFA8` | `92 F8 4F 23` | `LDRB.W R2, [R2, #0x34F]` | Read `theme_index` (`0=A, 1=B, 2=C, 3=D, 4=E`) |
| `0x03DFAE` | `01 2A 08 BF` | `CMP R2, #1` + `IT EQ` | Theme B (`hw_index = 1`) |
| `0x03DFB2` | `00 F5 9B 70` | `ADD.W R0, R0, #310` | `+1 × 310` (Block B `B_*`) |
| `0x03DFB8` | `02 2A 08 BF` | `CMP R2, #2` + `IT EQ` | Theme C (`hw_index = 2`) |
| `0x03DFBC` | `00 F5 1B 70` | `ADD.W R0, R0, #620` | `+2 × 310` (Block C `C_*`) |
| `0x03DFC2` | `04 2A 08 BF` | `CMP R2, #4` + `IT EQ` | **BUG-002:** Checks Theme E (`hw_index = 4`) third! |
| `0x03DFC6` | `00 F2 A2 30` | `ADDW R0, R0, #930` | Adds `3 × 310` (points to `D_*` instead of `E_*`!) |
| `0x03DFCC` | `03 2A 08 BF` | `CMP R2, #3` + `IT EQ` | **BUG-002:** Checks Theme D (`hw_index = 3`) fourth! |
| `0x03DFD0` | `00 F5 9B 60` | `ADD.W R0, R0, #1240` | Adds `4 × 310` (points to `E_*` instead of `D_*`!) |

* **2-Byte In-Place Fix for Stock `HIFIEC39.IMG`:**
  * Swap `0x03DFC2` (`04 2A` → `03 2A`) and `0x03DFCC` (`03 2A` → `04 2A`), OR swap the two `ADDW` immediates at `0x03DFC6` (`00 F5 9B 60`) and `0x03DFD0` (`00 F2 A2 30`).

### 6.2 `ROCK26[1616]` Final Entry Boundary Quirk
Because `Metadata[i+1]` stores the offset and dimensions for `ROCK26[i]` (`misalignment = +1`), the 1,617th resource (`ROCK26[1616]`, `E_USB_PLAYER5_(0,0).BMP`) has its name at `Metadata[1616]`, while its offset/dimensions must be read directly from the `ROCK26` header table at `0x009BCD32 + 1616 × 16`.


---

## 7. Exact Clock Scenario Table (`FREQ_TABLE` @ `0x04FA48`) & Codec Clock Selector (`0x0ABFFC`)

### 7.1 `fw1` 91-Entry Overlay Descriptor Table (`0x200–0xD68`)
* `0x200..0x204`: `base = 0x03050000`
* `0x204..0x208`: `count = 91` (`0x5B` overlays)
* `0x208..0xD68`: 91 × 32-byte entries (`{codeLoad, codeExec, codeLen, dataLoad, dataExec, dataLen, bssExec, bssLen}`):
  * `file_offset = 0x200 + (loadAddr - 0x03050000) + (ramAddr - execAddr)`

### 7.2 `FREQ_TABLE` (RAM `0x0307627C` → File Offset `0x04FA48`)
36 rows × 28 bytes (`7 × u32`: `{id, pll_hz, sys_core_hz, sys_hclk_hz, pclk_hz, hifi_core_hz, hifi_hclk_hz}`):

| Row (`id`) | Codec / Role | RAM Address | File Offset | `{PLL, CoreA, HCLK, PCLK, CoreB, CoreB_H}` (MHz) |
| :--- | :--- | :--- | :--- | :--- |
| `0` | Idle / 24 MHz Crystal | `0x0307627C` | `0x04FA48` | `0, 0, 0, 0, 0, 0` |
| `1` | Min Clamp | `0x03076298` | `0x04FA64` | `96, 96, 96, 96, 0, 0` |
| `5–6` | MP3 (`<=128k` / `>128k`) | `0x03076308` | `0x04FAD4` | `300, 150, 150, 75, 300, 300` |
| `7–8` | WMA / Opus (`low` / `high`) | `0x03076340` | `0x04FB0C` | `200, 150, 150, 75, 300, 300` |
| `9` | WAV | `0x03076378` | `0x04FB44` | `450, 148, 148, 48, 450, 450` |
| `10–11` | AAC (`low` / `high`) | `0x03076394` | `0x04FB60` | `200, 150, 150, 75, 300, 300` |
| `14–16` | OGG Vorbis (Std) | `0x03076404` | `0x04FBD0` | `300, 80, 80, 80, 400, 400` *(patched to `300 MHz` in HIFIEC58)* |
| `17` | OGG Vorbis (High) | `0x03076458` | `0x04FC24` | `480, 200, 200, 80, 480, 480` *(patched to `300 MHz` in HIFIEC58)* |
| `18` | APE / OGG (`>500k`) | `0x03076474` | `0x04FC40` | `480, 200, 200, 80, 480, 480` |
| `19` | FLAC | `0x03076490` | `0x04FC5C` | `400, 100, 100, 100, 400, 400` |
| `20–22` | ALAC / DFF / DSF | `0x030764AC` | `0x04FC78` | `480, 200, 200, 80, 480, 480` |
| `23–25` | Equalizer Boost (`<=48k`, `<=88.2k`, `>88.2k`) | `0x03076500` | `0x04FCCC` | `+36 MHz`, `+72 MHz`, `+140 MHz` added across all columns |
| `35` | Max Clamp | `0x03076650` | `0x04FE1C` | `480, 200, 200, 80, 480, 480` |

### 7.3 Codec Clock Selector (`Overlay 33` @ File `0x0ABFFC` & `Overlay 34` @ File `0x0C2C34`)
* **Enter Selector:** `RAM 0x0308685C` → File `0x0ABFFC` (10-entry `TBB` jump table at `0x0AC00A` for `CurrentCodec` `0..9`).
* **Exit Selector:** `RAM 0x0308B014` → File `0x0C2C34`.
* Because `FREQ_EnterModule(id)` and `FREQ_ExitModule(id)` set and clear bit `id` in a 64-bit active bitmask (`0x0301DC68`), clock optimizations must edit the frequency values inside `FREQ_TABLE` (`0x04FA48 + 28 * id`) rather than changing the `id` loaded by the selector.


---

## 8. Disassembled Boot/Shutdown Loops, Track Transition Delays, & `RockEQReduce9dB` (`HIFIEC39.IMG`)

All of the following binary patches are now integrated into [`StringExtractor.applyBinaryPatches()`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/src/lib/rse/extractors/string-extractor.ts) and [`HIFIEC39_FIXED.IMG`](file:///run/media/banglc/work/projects/vinai/P-004/ocean-flame/HIFIEC39_FIXED.IMG) (`Rockchip CRC32: 0x71489557`):

### 8.1 Fast Boot & Fast Power-Off Loops (`Overlay 0`)
* **Boot Animation (`sub_030549dc` @ File `0x02E1A8`):**
  * `0x02E1C2` (`RAM 0x030549F6`): `C8 20` (`MOVS R0, #200`) → `14 20` (`MOVS R0, #20`) — cuts pre-backlight delay from 200 ms to 20 ms.
  * `0x02E1F2` (`RAM 0x03054A26`): `32 20` (`MOVS R0, #50`) → `05 20` (`MOVS R0, #5`) — cuts per-frame `DelayMs` sleep from 50 ms to 5 ms.
  * `0x02E1F8` (`RAM 0x03054A2C`): `64 1C` (`ADDS R4, R4, #1`) → `E4 1C` (`ADDS R4, R4, #3`) — steps through `Z_POWERON1..36` by 3 frames (12 frames total in **~0.4s** instead of ~3.5s).
* **Power-Off Animation (`sub_030694e8` @ File `0x042CB4`):**
  * `0x042D32` (`RAM 0x03069566`): `32 20` (`MOVS R0, #50`) → `0F 20` (`MOVS R0, #15`) — cuts 10-iteration shutdown loop delay from 500 ms to 150 ms.
  * `0x042D5A` (`RAM 0x0306958E`): `4F F4 7A 70` (`MOV.W R0, #1000`) → `4F F0 FA 00` (`MOV.W R0, #250`) — cuts final pre-poweroff delay from 1,000 ms to 250 ms.

### 8.2 Track Transition, Pause, Resume, & Skip Delays (`Overlay 33`)
In stock V3.9.0, ~180 ms of the ~250 ms pause between tracks is caused by hardcoded `DelayMs()` calls around DAC soft-mute in `Overlay 33` (`f_cl = 0x0ABDF0`, `ce = 0x03086650`):
* `0x0ACB08` (`RAM 0x03087368`, `AudioStart`): `50 20` (`MOVS R0, #80`) → `0F 20` (`MOVS R0, #15`)
* `0x0ADECE` (`RAM 0x0308872E`, `AudioStop`): `64 20` (`MOVS R0, #100`) → `0F 20` (`MOVS R0, #15`)
* `0x0AE5BA` (`RAM 0x03088E1A`, `AudioPause`): `64 20` (`MOVS R0, #100`) → `0F 20` (`MOVS R0, #15`)
* `0x0AE5F4` (`RAM 0x03088E54`, `AudioResume`): `64 20` (`MOVS R0, #100`) → `0F 20` (`MOVS R0, #15`)
* `0x0AE68C` (`RAM 0x03088EEC`, `AudioSeek/Skip`): `64 20` (`MOVS R0, #100`) → `0F 20` (`MOVS R0, #15`)

### 8.3 `RockEQReduce9dB` Equalizer Volume Drop Fix (`Overlay 33` @ File `0x0AF1F6`)
Called from `Overlay 37` (`0x0308AEC6` → `BL 0x03089A56`), `RockEQReduce9dB` scales every PCM sample before biquad filtering:
* `0x0AF1FA` (`RAM 0x03089A5A`): `03 24` (`MOVS R4, #3`, `3/8 = 0.375 = -8.52 dB`) → `06 24` (`MOVS R4, #6`, `6/8 = 0.75 = -2.50 dB`).
* `0x0AF1FC` (`RAM 0x03089A5C`): `4F F0 07 0C` (`MOV.W R12, #7`, `7/16 = 0.4375 = -7.18 dB`) → `4F F0 0C 0C` (`MOV.W R12, #12`, `12/16 = 0.75 = -2.50 dB`).
* Reclaims **+6.0 dB of volume** when EQ presets are enabled while preserving `-2.5 dB` of headroom.

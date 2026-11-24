# Echo Mini Custom Firmware `4.0.1` — Engineering Notes (2026-11-24)

Consolidated reverse-engineering findings, implemented patches, hardware lessons, and active Bluetooth audit notes from the **V4.0.0 (`HIFIEC40.IMG`) → `4.0.1`** development session on the **FiiO Snowsky Echo Mini (8GB `HIFIEC`)**.

All implemented patches live in [`src/lib/rse/extractors/string-extractor.ts`](../src/lib/rse/extractors/string-extractor.ts) (`applyBinaryPatchesV400()` and `restrictToEnglishAndJapanese()`).

---

## 1. V4.0.0 (`HIFIEC40.IMG`) Module Map Reference

Key ARM Cortex-M3 (Thumb-2 LE) modules used throughout `4.0.1` (`91` overlays total):

| Mod | Role | Code File Offset | Code VMA | Code Size | Data File Offset | Data VMA |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **0** | Resident kernel, UI, power, BT UART, CS43131, `FREQ_TABLE` | `0x0297CC..0x0554FC` | `0x03050000` | `0x2BD30` | `0x0554FC` | `0x03004000` |
| **1** | Boot / FW updater / battery power-on check | `0x056AE0..0x0580E4` | `0x0307B490` | `0x01604` | `0x0580E4` | `0x0301E6D8` |
| **9** | USB DAC / DATA detection prompt | `0x07F584..0x0800B4` | `0x0307E278` | `0x00B30` | `0x0800B4` | `0x030414B0` |
| **11** | USB Audio Class 1.0 (UAC 1.0) DAC handler & PCM scaler | `0x07D7D4..0x07E3E4` | `0x0307C6F4` | `0x00C10` | `0x07E3E4` | `0x0301E9A0` |
| **14** | Audio / system bridge | `0x09F400..0x09FCA0` | `0x0307BD20` | `0x008A0` | `0x09FCA0` | `0x0301E72C` |
| **21** | Main Menu & native `SysReboot` (`0x0307B65E`) | `0x08130C..0x081F64` | `0x0307B490` | `0x00C58` | `0x081F64` | `0x0301E6D8` |
| **27** | Now Playing UI (volume banner, scrubbing, prev track) | `0x087794..0x08BDA4` | `0x0307B490` | `0x04610` | `0x08BDA4` | `0x0301E6D8` |
| **32** | Settings UI, `FactoryReset`, `SetLanguage`, About | `0x09945C..0x09E44C` | `0x0307B490` | `0x04FF0` | `0x09E44C` | `0x0301E6D8` |
| **33** | Audio playback engine, DAC ramps, EQ, idle timer | `0x0AEBF4..0x0B308C` | `0x03087D1C` | `0x04498` | `0x0B308C` | `0x03034328` |
| **60** | Audio / hardware helper | `0x0E9BC8..0x0EA980` | `0x03093EE8` | `0x00DB8` | `0x0EA980` | `0x03034328` |
| **84** | Bluetooth UI, scan/pair manager, BT UART parser | `0x0912B4..0x092D3C` | `0x0307B490` | `0x01A88` | `0x092D3C` | `0x0301E6D8` |

*Mod 0 address conversion:* `foff = vma - 0x03026834` (i.e., `0x03050000` maps to `0x0297CC`).

---

## 2. Implemented & Verified `4.0.1` Patches (`d35a870..fd3e251`)

### 2.1 Battery & Clock Architecture Breakthrough (`7r`, `d35a870`, `f8730df`)
* **Root Cause of Stock Overclock / Battery Drain:**
  * In stock V4.0.0 (`FREQ_TABLE` @ `foff 0x05110C`), **Bit 3 is permanently leaked at boot** and **Bit 4 (`+48 MHz`)** plus **EQ boost rows `23..25`** add non-divisible offsets into the active frequency sum.
  * When `PLL % CoreA != 0`, the clock solver multiplies the hardware PLL up to **`1.34–1.44 GHz`** and overclocks Core A to **`205–232 MHz`** with SRAM overdrive enabled on almost every codec.
* **Fix:**
  * Neutralized leaked/additive rows `3`, `4`, `23`, `24`, `25` (`[0, 0, 0, 0, 0, 0]`).
  * Set clean integer PLL divisors across all codecs:
    * Idle/Min (`row 1`): `96 / 96 / 96 / 48 / 0 / 0 MHz`
    * MP3 (`rows 5–6`) & WAV (`row 9`): `192 / 96 / 96 / 48 / 192 / 192 MHz` (`192 % 96 == 0`)
    * Opus / AAC / OGG (`rows 7–8, 10–17`): `300 / 100 / 100 / 50 / 300 / 300 MHz`
    * FLAC (`row 19`): `400 / 100 / 100 / 50 / 400 / 400 MHz`
    * APE / ALAC / DFF / DSF (`rows 18, 20–22`): `480 / 160 / 160 / 80 / 480 / 480 MHz`
  * Enabled **Screen-ON `__WFI`** in `Mod 0 @ 0x418C6` (VMA `0x030680FA`): `bne.n 0x306810e` (`08 d1`) → `nop` (`00 bf`).

### 2.2 Dumb Wall-Charger USB OTG PHY Power Leak (`7s`, `d35a870`)
* **Root Cause:** In `Mod 0 USB_DetectPoll` (`0x42028`), `status == 2` (`USBSusp`) bypassed the 3-second detection timeout forever on dumb USB wall chargers, and on timeout it failed to call `USB_DetectStop` (`0x030687EE`), leaving the USB PHY, clocks, and IRQ 21 powered on.
* **Fix:** NOPed the `status == 2` bypass at `0x42028` and patched `0x4203C` to call `bl 0x030687EE` (`USB_DetectStop`).

### 2.3 USB DAC / DATA Prompt Fixes (`Mod 9`, `7q`, `d35a870`, `64340dc`, `6383cbf`)
* **Critical Linux xHCI Timing Lesson:** Extending the Mod 9 prompt timeout to `10s` caused Linux xHCI's **5-second `GET_DESCRIPTOR` timeout** to expire before fallback. Setting the timeout to **`4.0s` (`400` ticks @ `0x7F62A`)** beats xHCI cleanly while giving enough time to switch to USB DAC.
* **Default Fallback & True Charge-Only Cancel:**
  * Timeout falls back to **DATA (`r7 = 0`)** instead of last-used mode (`0x7F630`).
  * Separated the **Play-on-DATA** path (`0x7F696`: `movs r7, #0`) from the **Back key Charge-Only Cancel** path (`0x7F668`/`0x7F670` → stub at `0x7F708` returning `r7 = 2` → cancel handler at `0x7F6F8` calling `USB_DetectStop` + `SendMsg(10)`).
  * Skipped the 5-frame toggle animation loop (`0x7F6EC`).

### 2.4 LiPo OCV 3-Digit Battery % HUD & Thumb Encoding Lesson (`7a–7g`, `d35a870`, `f3f4e01`)
* Added global status-bar 3-digit battery percentage using an 11-point piecewise-linear LiPo OCV curve (`3450..4150 mV` in 4 mV steps @ `0x03064B26`), `-90 mV` charging IR compensation, EMA-smoothed mV storage (`SmoothStoreMV @ 0x03064B12`), and linearized 4-bar thresholds (`[3450, 3530, 3640, 3760, 3910] mV` @ `0x55CB4`, post-charge `3910 mV` @ `0x3FC80`).
* **Encoding Lesson (`f3f4e01`):** In Thumb-1 `ADDS Rd, Rn, Rm` (`0001100 Rm Rn Rd`), `0x1922` decodes as `adds r2, r4, r4` (`r4*2`) whereas `0x1912` is `adds r2, r2, r4` (`r2 + r4`). Always disassemble hand-assembled bytes from the compiled `.IMG` before flashing!

### 2.5 24-Bit/32-Bit PCM EQ Unlock & `RockEQReduce9dB` (`5a–5b`, `d35a870`)
* Unlocked the stock 31-band 24-bit biquad EQ for 24-bit and 32-bit PCM at `Mod 0 @ 0x40392` and `Mod 33 @ 0xAF79C` (`cmplt r0, #24` → `cmplt r0, #33` inside `itt lt` after `cmp r1, #8`, so DSD codecs `>= 8` remain bypassed).
* Reclaimed `+6.0 dB` in `RockEQReduce9dB` (`Mod 33 @ 0xB200A`: `-8.5/-7.2 dB` → `-2.50 dB` headroom).

### 2.6 First-Time Setup / Factory Reset Chinese Language Revert Fix (`6e–6f`, `7ad1a90`)
* **Root Cause:** In 2-language mode (`gLangMap = [2, 3]`, `gLangTotalNum = 2`), stock `Mod 32 FactoryReset` (`0x9C444`) wrote `DefaultLanguage = 2` directly into `gCurLangIdx` (`0x0301C6B8`) without updating `gSysLanguage (+3)`. On first-time setup, index `2` was out-of-bounds and resolved to `gLangMap[2] = 0` (Simplified Chinese).
* **Fix:** Patched `Mod 32 FactoryReset` (`0x9C444`) in-place to write `gCurLangIdx = 0`, `gSysLanguage = 2`, `gSysConfig.Language = 2`, and added a bounds guard in `Mod 32 SetLanguage(r0)` (`0x9C208`) clamping `r0 > 1` → `0` and computing `r1 = r0 + 2` directly.

### 2.7 USB DAC Quiet Volume & Broken UAC 1.0 Feature Unit Fix (`7u`, `db04d10`)
* **Root Causes:**
  1. Stock `Mod 11` reported non-compliant UAC 1.0 Feature Unit ranges: `GET_MIN = 0x8000` (`-128 dB`), `GET_MAX = 0x80FF` (`-127 dB`), `GET_CUR = 0x80FF`, breaking ALSA/PipeWire/Android/Windows host volume sliders, and `SET_CUR` (`0x0307C788`) only parsed `0x8000..0x80FF`.
  2. `Mod 0 CS43131_SetVolume_UsbDac` (`0x03062000`) computed `122 - vol`, capping `120/120` at `-1.0 dB` (`reg = 2`) instead of `0.0 dB` (`reg = 0`).
  3. `Mod 32 FactoryReset` (`0x9C5B4`) defaulted USB DAC hardware volume `gSysConfig[20]` to `40/120` (`-41 dB`).
* **Fix (keeping `Mod 11` PCM scaler @ `0x0307CB38` active — no bypass):**
  * `Mod 11` Feature Unit (`0x7D9F2`, `0x7DA12`, `0x7DA20..0x7DA33`, `0x7DA4A`): `GET_MIN = 0xC400` (`-60.0 dB`), `GET_MAX = 0x0000` (`0.0 dB`), `GET_RES = 0x0100` (`1.0 dB`), and live `GET_CUR` returning `((vol - 60) << 8)` from `[0x0301E9A0]`.
  * `Mod 11 SET_CUR` (`0x0307C788`, `foff 0x7D868`): Decodes signed 16-bit LE UAC dB (`-60..0 dB`) with `+0x3C80` round-to-nearest → `[0x0301E9A0] = 0..60`.
  * `Mod 0 CS43131_SetVolume_UsbDac` (`0x3B80E..0x3B815`): `120 - vol` (`0.0 dB` full scale at `120/120`).
  * `Mod 32 FactoryReset` (`0x9C5B4`): default `gSysConfig[20] = 100/120` (`-10 dB`).

### 2.8 Battery-Safe `"Restart / Update"` Menu Entry (`7t`, `b0397eb`, `fd3e251`)
* **Critical Hardware Lesson:** Firing a raw hardware watchdog reset (`b0397eb`) caused the Echo Mini to **shut down completely on battery**. Disassembling `Mod 1 @ 0x0307B570` revealed that on cold/WDT boot, `Mod 1` powers off unless at least one of these is true:
  1. USB VBUS is present,
  2. The physical Power button is held, OR
  3. The magic string `"NanoCRebootFlag\0"` is present in SRAM at **`0x0309FFF0`**.
* **Proper Native Fix (`fd3e251`):**
  * Repurposed dormant E-Book leaf `[378]` as a 3rd child of `[318]` *Power Off Settings* (`"Restart / Update"` / `"再起動 / 更新"`).
  * Installed a 24-byte stub in `Mod 32 @ 0x030802BC` (`foff 0x9E288`) that sends `Msg 184`, calls `Win_Switch(0, &0x55)` (`Win 0` = `Mod 21 MainMenu`), and exits via `SaveSysConfig(1)` (`0x0307FCEA`).
  * Hooked `Mod 21 MainMenuInit @ 0x0307B49E` (`foff 0x8131A`, 8 bytes): `cmp r0, #0x55; beq.w 0x0307B65E; nop`.
  * `0x0307B65E` is Rockchip's native 304-byte **`SysReboot`**: stops audio/codec/LCD/DMA, unmounts FS, writes `"NanoCRebootFlag\0"` to `0x0309FFF0`, resets PLL/NVIC/CRU/GRF, remaps BootROM (`0x0305302E(0)`), and fires `SCB->AIRCR = 0x05FA0007` (`SYSRESETREQ`). On reboot, `Mod 1` stays ON on battery and automatically scans internal NAND root for `ECHOMINI.IMG` / `HIFIEC00..97.IMG`.

### 2.9 Bluetooth & Top-Bar Overlapping Text + BT Sudden-Shutdown Fixes (`7v`)
* **Overlapping Text Fixes (All In-Place):**
  1. **Top-Bar Header Clamping (`15` sites across `Mod 84`, `Mod 27`, `Mod 32`):**
     * Top status bar geometry (`320×170`, `y = 0..19`): Volume (`x = 23..47`), Headphone icon (`x = 49..63`), **Clear Center Gap (`x = 65..198`)**, BT icon (`x = 200..210`), MicroSD icon (`x = 218..226`), Repeat icon (`x = 234..249`, Now Playing), Battery % (`x = 259..283`), Battery icon (`x = 288..307`).
     * Stock `Mod 84` (`4` sites), `Mod 27` (`4` sites), and `Mod 32` (`7` sites) centered titles in `(x=0, y=3, w=320)`, smashing any title `> 80 px` straight into the BT icon at `x = 200` (and SD icon at `x = 218`).
     * Patched all 15 `DrawStringInRect` calls in-place to **`(x=65, y=3, w=134)`** (`x = 65..198`), fixed `Mod 84`'s header height from `h = 12` → `h = 16` (preventing descender clipping), and shortened Japanese `[302]` `"ペアリング済み機器"` (`144 px`) → **`"ペア済み機器"`** (`96 px`).
  2. **`Mod 84` Marquee Scroll Ghosting (`0x0307B870`, `foff 0x91694`):** Changed `add.w r5, r9, #101` → `add.w r5, r9, #99` (`x = 28..127` = `100 px` inclusive) to match `fw_pic[141]` (`SEL_ICONPART0`, `100×40`) so marquee erase leaves zero edge ghost pixels.
  3. **`Mod 84` Marquee Scroll Color (`0x0307BEA8`, `foff 0x91CCC`):** Changed `ldr r0, [pc, #700]` (`[0x0301C062]` unselected color) → `ldr r0, [pc, #708]` (`[0x0301C060]` selected color).
  4. **`Mod 84` Empty Scan List Ghost Row (`0x0307BB54..0x0307BB69`, `foff 0x91978..0x9198D`):** Guarded `device_count == 0` → `beq.n 0x0307BB4E` (`b.w 0x0307BE18`) so an empty scan list no longer draws a stale row 0.
* **Sudden-Shutdown & SRAM-Corruption Fixes (All In-Place):**
  1. **`CQO` Name Buffer Overflow & `< 6` Underflow (`Mod 0 @ 0x03067C12` & `Mod 84 @ 0x0307CC7C`):** Replaced unsigned `uxth` length math with signed 32-bit `10*(d0-'0') + (d1-'0') - 6`, rejecting `<= 0` (eliminating `65530..65535` 64 KB SRAM wipe) and `> 93` (UART garbage), and clamping `> 31` → `31` so `gSysConfig[808..839]` + NUL can never overflow into `gSysConfig[840+]`.
  2. **`CS` Scan Result `< 6` Underflow (`Mod 84 @ 0x0307CA6A`, `foff 0x9288E`):** Replaced `lsls/lsrs/beq` with `subs r0, r0, #6; ble.n 0x0307CB04; mov r2, r0; nop` so short/malformed `CS00..CS06` packets skip cleanly instead of wiping SRAM.
  3. **`CLOK` Paired List Overflow (`Mod 84 @ 0x0307C8E4`, `foff 0x92708`):** Replaced redundant pre-zero loop with `cmp r0, #6; itt cs; movcs r0, #5; strbcs.w r0, [r7, #841]; b.n 0x0307C902` so pairing a 7th+ device overwrites slot 5 cleanly without overflowing `gSysConfig[580..807]`.
  4. **Low-Battery Voltage Dip Debounce (`Mod 0 @ 0x030665AE`, `foff 0x3FD7A`):** Increased consecutive `< 3450 mV` shutdown debounce from `20` (~2s) → **`60`** (~6s) to ride out transient BT radio TX current spikes.

---

## 3. Bluetooth Reverse-Engineering Reference (All Bugs Patched in `7v`)

### 3.1 Bluetooth Hardware & SRAM Architecture
* **External BT Chip:** Identifies over **UART3 @ 115200 baud** with `"CV15"` banner (`Mod 84 @ 0x0307B4B8`, `0x0307B520`).
* **GPIO Pins (Port 2):**
  * `(2, 7)`: BT chip power enable.
  * `(2, 16)` & `(2, 17)`: BT control / reset lines.
  * `(2, 0)` & `(2, 14)`: Audio routing mux toggled on BT connect/disconnect (`Mod 0 @ 0x03067D24`, `Mod 33 @ 0x0308A360`, `Mod 84 @ 0x0307C57E`).
* **Key SRAM Addresses:**
  * `gSysConfig` (`0x0301C0D0`):
    * `[574..579]` (6 B): Active BT device MAC address.
    * `[580..807]` (228 B = `6 × 38 B`): Paired device list (6 B MAC + 32 B UTF-8 name per entry).
    * `[808..839]` (32 B): Active BT device UTF-8 name.
    * `[840]`: Active paired index.
    * `[841]`: Paired device count (`0..6`).
    * `[842]`: BT connected flag (`0/1`).
    * `[843]`: BT enabled flag (`0/1`).
    * `[844]`: USB mode.
  * `0x0301C0A8`: `gIsBtAudio` audio routing flag.
  * `0x030054A0`: BT UART RX buffer (100–128 B).
  * `0x03005520`: BT UART TX buffer (`0x03004116` = TX length, `0x03004104` = UART TX count).
  * `0x0300411C`: BT UI state (`0` = idle, `1` = scanning, `2` = connecting, `7` = error/exit).
  * `0x0301E6D8`: `Mod 84` list state (`[0]` total count, `[1]` selected 1-based index, `[2]` page/scroll state).
  * `0x0301E704`: `Mod 84` scanned device array (6 × 38 B: 6 B MAC + 32 B name).
  * `0x0301E7E8`: `Mod 84` UTF-16LE marquee scroll buffer.
* **UART Protocol (`C...` ASCII frames):** `CP`, `CC`, `CA`, `CB`, `CT`, `CQO` (connected + name/MAC), `CQS` (scanning), `CQL` (connecting), `CQI` (idle), `CS` (scan result), `CL` (link/pair), `CH`, `CY`.
* **Verified Clean Power/Timer Paths (No Patch Needed):**
  * **BT Auto-Off Timer (`Mod 0 @ 0x03067F78..0x03067FF4`):** After `0x7530` (`30,000` ticks = 300s) enabled-but-unconnected, powers down only the BT chip GPIOs (not the system).
  * **Idle Power-Off Timer (`IdleTimer` @ `0x030047E0`):** Reset during active music playback in `Mod 33 @ 0x0308A34C` regardless of BT state; only started on pause/stop (`0x03088B42`).
  * **BT Power-On Wait Loop (`Mod 84 @ 0x0307B4D4`):** Calls `Watchdog_Clear` (`0x0306228C`) every 1 ms inside the 5s wait loop.

### 3.2 `ROCK26IMAGERES` Verified Status Bar & BT UI Asset Dimensions
Header metadata table at `foff 0x9C153E + 32 + id * 16` (`u16 width`, `u16 height`):
* `pic[95]` / `pic[323]` (Battery icon): `20×12` at `x = 288, y = 4`
* `pic[291..300]` (HUD digits): `9×12` (Volume at `x = 23..47`, Battery % at `x = 259..283`, `y = 4`)
* `pic[225..226]` (Headphone icon): `15×14` at `x = 49, y = 3`
* `pic[308..310]` (Bluetooth icon): `11×12` at `x = 200, y = 4`
* `pic[223..224]` (MicroSD icon): `9×11` at `x = 218, y = 5`
* `pic[134..136]` (`SEL_ICON1..3` highlight bars): `129×24` at `x = 4, y = 23 + 24*row`
* `pic[141]` (`SEL_ICONPART0` marquee erase strip): `100×40` at `x = 28, y = 28 + 24*row`

---

## 4. Workflow & Tooling Rules Confirmed Today
* `bun run scripts/fw-eval.ts browse <IMG> <hex_foff> <len>` takes a **hex file offset** (not `mod:vma`).
* Always disassemble every patched instruction/branch/literal pool from the compiled `.IMG`, verify **idempotency** (`0`-byte diff on re-patching), and verify **Rockchip CRC32 (`valid=true`)** before flashing.
* Keep `.IMG` and `.zip` firmware binaries untracked/gitignored; push only to `origin` (`lechibang-1512/earth-lava`), never `upstream`.

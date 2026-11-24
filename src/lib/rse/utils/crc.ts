/**
 * Rockchip RKnano Firmware Trailer CRC32 (Polynomial 0x04C10DB7)
 *
 * All Echo Mini / RKnano .IMG files end with a 4-byte little-endian CRC32
 * computed over bytes [0 .. length - 4] using non-reflected polynomial 0x04C10DB7
 * (init = 0x00000000, xorOut = 0x00000000).
 *
 * Without updating this 4-byte trailer after modifying bitmaps, fonts, themes, or strings,
 * the RKnano bootloader CRC check fails or ignores the firmware image.
 */

const RKNANO_CRC32_POLY = 0x04c10db7;

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = (i << 24) >>> 0;
		for (let k = 0; k < 8; k++) {
			c = c & 0x80000000 ? (((c << 1) ^ RKNANO_CRC32_POLY) >>> 0) : (c << 1) >>> 0;
		}
		table[i] = c;
	}
	return table;
})();

/**
 * Compute the Rockchip RKnano CRC32 over the payload (excluding the 4-byte trailer)
 */
export function computeFirmwareCrc32(firmware: Uint8Array): number {
	const end = firmware.length - 4;
	let crc = 0;
	for (let i = 0; i < end; i++) {
		crc = ((crc << 8) ^ CRC32_TABLE[((crc >>> 24) ^ firmware[i]) & 0xff]) >>> 0;
	}
	return crc >>> 0;
}

/**
 * Read the stored 4-byte little-endian CRC32 trailer at EOF - 4
 */
export function readStoredFirmwareCrc32(firmware: Uint8Array): number {
	const pos = firmware.length - 4;
	return (
		(firmware[pos] |
			(firmware[pos + 1] << 8) |
			(firmware[pos + 2] << 16) |
			(firmware[pos + 3] << 24)) >>>
		0
	);
}

/**
 * Synchronize the 512-byte header (0x000..0x200) to its mirror at fw_end (read from 0x1F4, e.g. 0x1FC4000),
 * and if the BCD build date at 0x000..0x004 is stock V3.9.0 (2026-08-24 = 26 20 24 08), advance it to
 * 2026-08-25 (26 20 25 08) so the RKnano dual-bank loader (fw1 vs fw2) always selects the patched image.
 */
export function syncFirmwareHeaderAndDate(firmware: Uint8Array): void {
	if (firmware.length < 0x200) return;

	// Check RKnanoFW magic at 0x1F8
	const isRkNano =
		firmware[0x1f8] === 0x52 && // 'R'
		firmware[0x1f9] === 0x4b && // 'K'
		firmware[0x1fa] === 0x6e && // 'n'
		firmware[0x1fb] === 0x61; // 'a'
	if (!isRkNano) return;

	// If BCD date is stock 2026-08-24 (0x26, 0x20, 0x24, 0x08), bump to 2026-08-25
	if (
		firmware[0] === 0x26 &&
		firmware[1] === 0x20 &&
		firmware[2] === 0x24 &&
		firmware[3] === 0x08
	) {
		firmware[2] = 0x25;
	}

	// Read fw_end from 0x1F4 (little-endian uint32)
	const fwEnd =
		(firmware[0x1f4] |
			(firmware[0x1f5] << 8) |
			(firmware[0x1f6] << 16) |
			(firmware[0x1f7] << 24)) >>>
		0;

	if (fwEnd > 0 && fwEnd + 0x200 <= firmware.length - 4) {
		firmware.set(firmware.subarray(0, 0x200), fwEnd);
	}
}

/**
 * Sync header mirror + BCD date, then recompute and write the 4-byte little-endian Rockchip CRC32 trailer in place
 */
export function updateFirmwareCrc32(firmware: Uint8Array): number {
	syncFirmwareHeaderAndDate(firmware);
	const crc = computeFirmwareCrc32(firmware);
	const pos = firmware.length - 4;
	firmware[pos] = crc & 0xff;
	firmware[pos + 1] = (crc >>> 8) & 0xff;
	firmware[pos + 2] = (crc >>> 16) & 0xff;
	firmware[pos + 3] = (crc >>> 24) & 0xff;
	return crc;
}


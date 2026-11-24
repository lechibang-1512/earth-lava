#!/usr/bin/env bun
/**
 * Ocean Flame CLI - Fast command-line firmware explorer & asset modifier for Echo / Echo Mini
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { FirmwareAnalyzer } from '../src/lib/rse/extractors/firmware-analyzer.js';
import { ResourceExtractor } from '../src/lib/rse/extractors/resource-extractor.js';
import { StringExtractor, LANGUAGE_NAMES } from '../src/lib/rse/extractors/string-extractor.js';
import { convertToBmp } from '../src/lib/rse/utils/bitmap.js';
import {
	computeFirmwareCrc32,
	readStoredFirmwareCrc32,
	updateFirmwareCrc32
} from '../src/lib/rse/utils/crc.js';

const DEFAULT_FW_PATHS = [
	'/run/media/banglc/ECHO MINI/HIFIEC39.IMG',
	path.resolve(import.meta.dir, '../static/HIFIEC39.IMG'),
	'/run/media/banglc/work/HIFIEC39.IMG'
];

function resolveFirmwarePath(inputPath?: string): string {
	if (inputPath && inputPath !== 'device' && inputPath !== 'default') {
		if (!fs.existsSync(inputPath)) {
			console.error(`Error: File not found: ${inputPath}`);
			process.exit(1);
		}
		return inputPath;
	}
	for (const candidate of DEFAULT_FW_PATHS) {
		if (fs.existsSync(candidate)) {
			return candidate;
		}
	}
	console.error('Error: Could not find firmware image. Specify a path to HIFIEC39.IMG.');
	process.exit(1);
}

function printHelp() {
	console.log(`
Ocean Flame CLI - Echo / Echo Mini Firmware Tool

Usage:
  bun run cli info [firmware.img]
    Show firmware partition, address, CRC32 verification, and asset summary (defaults to Echo Mini V3.9.0)

  bun run cli list [firmware.img] [filter]
    List embedded bitmaps (optional filter substring, e.g. TAPE, POWERON)

  bun run cli extract <firmware.img|default> <output_dir> [filter]
    Extract bitmaps to BMP files

  bun run cli replace <firmware.img|default> <image_name> <replacement.bmp> <output_firmware.img>
    Replace a bitmap in the firmware, update Rockchip CRC32, and write the modified firmware image

  bun run cli strings [filter] [--lang=2]
    List embedded UI strings in Partition 4 (default: English, lang=2)

  bun run cli fix-strings [output_firmware.img]
    Apply curated English translation & typo fixes in-place and update CRC32 (defaults to ./HIFIEC39_FIXED.IMG)

  bun run cli set-string <id> "<new_text>" [output_firmware.img]
    Set a specific English UI string (0..452, max 99 chars) in-place and update CRC32

  bun run cli deploy <firmware.img>
    Verify/update CRC32, stage as HIFIEC39.IMG onto the connected Echo Mini, sync, and safely unmount
`);
}

const args = process.argv.slice(2);
const command = args[0];

if (!command || command === '--help' || command === '-h') {
	printHelp();
	process.exit(0);
}

function loadFirmware(filePath?: string): { path: string; data: Uint8Array } {
	const resolved = resolveFirmwarePath(filePath);
	return { path: resolved, data: new Uint8Array(fs.readFileSync(resolved)) };
}

switch (command) {
	case 'info': {
		const { path: fwPath, data: fwData } = loadFirmware(args[1]);
		console.log(`Firmware: ${fwPath} (${(fwData.length / 1024 / 1024).toFixed(2)} MB)`);

		const storedCrc = readStoredFirmwareCrc32(fwData);
		const calcCrc = computeFirmwareCrc32(fwData);
		console.log(
			`Rockchip CRC32 (0x04C10DB7): stored=0x${storedCrc.toString(16)}, calculated=0x${calcCrc.toString(16)} (${storedCrc === calcCrc ? 'VALID' : 'INVALID!'})`
		);

		const analyzer = new FirmwareAnalyzer(fwData);
		const partition = analyzer.getFirmwarePartition();
		console.log(`Partition 2 (Firmware): offset=0x${partition.offset.toString(16)}, size=${partition.size} bytes`);

		const smallBase = analyzer.detectSmallBase();
		console.log(`Small Font Base: 0x${smallBase.toString(16)}`);

		const extractor = new ResourceExtractor(fwData);
		const tableOffset = extractor.findMetadataTableInPart5();
		console.log(`Resource Metadata Table: ${tableOffset ? '0x' + tableOffset.toString(16) : 'Not found'}`);

		const bitmaps = extractor.listDirectory();
		console.log(`Total Embedded Bitmaps: ${bitmaps.length}`);

		const strExt = new StringExtractor(fwData);
		console.log(`Total UI Languages (Part 4): ${strExt.getLanguageCount()} (${strExt.listStrings(2).length} strings/language)`);
		break;
	}

	case 'list': {
		let fwArg = args[1];
		let filterArg = args[2];
		if (fwArg && !fwArg.endsWith('.IMG') && !fwArg.endsWith('.img') && fwArg !== 'default' && fwArg !== 'device' && !fs.existsSync(fwArg)) {
			filterArg = fwArg;
			fwArg = 'default';
		}
		const filter = (filterArg || '').toUpperCase();
		const { path: fwPath, data: fwData } = loadFirmware(fwArg);
		console.log(`Loaded: ${fwPath}`);
		const extractor = new ResourceExtractor(fwData);
		const bitmaps = extractor.listDirectory();

		const filtered = filter ? bitmaps.filter((b) => b.name.toUpperCase().includes(filter)) : bitmaps;

		console.log(`Found ${filtered.length} bitmap(s)${filter ? ` matching "${filter}"` : ''}:`);
		console.log('------------------------------------------------------------');
		console.log('Name'.padEnd(35) + 'Dimensions'.padEnd(15) + 'Size (bytes)');
		console.log('------------------------------------------------------------');
		for (const b of filtered) {
			console.log(
				`${b.name.padEnd(35)}${(b.width + 'x' + b.height).padEnd(15)}${b.size}`
			);
		}
		break;
	}

	case 'extract': {
		const fwPath = args[1];
		const outDir = args[2];
		const filter = (args[3] || '').toUpperCase();
		if (!fwPath || !outDir) {
			console.error('Usage: bun run cli extract <firmware.img|default> <output_dir> [filter]');
			process.exit(1);
		}
		const { data: fwData } = loadFirmware(fwPath);
		const extractor = new ResourceExtractor(fwData);
		const bitmaps = extractor.listDirectory();

		const filtered = filter ? bitmaps.filter((b) => b.name.toUpperCase().includes(filter)) : bitmaps;

		fs.mkdirSync(outDir, { recursive: true });
		console.log(`Extracting ${filtered.length} bitmap(s) to ${outDir}...`);

		let extracted = 0;
		for (const b of filtered) {
			const raw = extractor.readBitmap(b.name);
			if (!raw) continue;
			const bmp = convertToBmp(raw, b.width, b.height);
			if (!bmp) continue;

			const filePath = path.join(outDir, b.name);
			fs.writeFileSync(filePath, bmp);
			extracted++;
		}
		console.log(`Successfully extracted ${extracted} BMP files.`);
		break;
	}

	case 'replace': {
		const fwPath = args[1];
		const imageName = args[2];
		const newBmpPath = args[3];
		const outFwPath = args[4];

		if (!fwPath || !imageName || !newBmpPath || !outFwPath) {
			console.error('Usage: bun run cli replace <firmware.img|default> <image_name> <replacement.bmp> <output_firmware.img>');
			process.exit(1);
		}

		const { data: fwData } = loadFirmware(fwPath);
		if (!fs.existsSync(newBmpPath)) {
			console.error(`Error: Replacement BMP not found: ${newBmpPath}`);
			process.exit(1);
		}

		const replacementBmp = new Uint8Array(fs.readFileSync(newBmpPath));
		const extractor = new ResourceExtractor(fwData);

		console.log(`Replacing "${imageName}" with ${newBmpPath}...`);
		const ok = extractor.replaceBitmapFromBmp(imageName, replacementBmp);
		if (!ok) {
			console.error(`Failed to replace bitmap "${imageName}". Check that dimensions match the original.`);
			process.exit(1);
		}

		const modifiedFw = extractor.getFirmwareData();
		const crc = updateFirmwareCrc32(modifiedFw);
		fs.writeFileSync(outFwPath, modifiedFw);
		console.log(`Saved modified firmware to ${outFwPath} (CRC32: 0x${crc.toString(16)})!`);
		break;
	}

	case 'strings': {
		const langArg = args.find((a) => a.startsWith('--lang='));
		const langIndex = langArg ? Number(langArg.split('=')[1]) : 2;
		const filterArg = args.slice(1).find((a) => !a.startsWith('--')) || '';
		const { path: fwPath, data: fwData } = loadFirmware('default');
		const strExt = new StringExtractor(fwData);
		const entries = strExt.listStrings(langIndex);
		const filtered = filterArg
			? entries.filter((e) => e.text.toLowerCase().includes(filterArg.toLowerCase()))
			: entries;

		console.log(`Firmware: ${fwPath} | Language [${langIndex}]: ${LANGUAGE_NAMES[langIndex] || 'Unknown'}`);
		console.log(`Showing ${filtered.length} of ${entries.length} UI strings:`);
		console.log('--------------------------------------------------------------------');
		for (const e of filtered) {
			console.log(`[${String(e.id).padStart(3)}] (0x${e.stringOffset.toString(16)}): ${JSON.stringify(e.text)}`);
		}
		break;
	}

	case 'fix-strings': {
		const outFwPath = args[1] || path.resolve(process.cwd(), 'HIFIEC39_FIXED.IMG');
		const { path: fwPath, data: fwData } = loadFirmware('/run/media/banglc/work/HIFIEC39.IMG');
		const strExt = new StringExtractor(fwData);

		const ecpatchPath = path.resolve(process.cwd(), 'docs/HIFIEC58.ecpatch');
		if (fs.existsSync(ecpatchPath)) {
			const ecpatchBytes = new Uint8Array(fs.readFileSync(ecpatchPath));
			const patchedBytes = strExt.applyEcPatch(ecpatchBytes);
			console.log(
				`Applied HIFIEC58.ecpatch (${patchedBytes.toLocaleString()} bytes: 16-bit Ogg Vorbis + 300MHz Ogg Clock + libopus 1.5.2)`
			);
		}

		const changes = strExt.applyEnglishFixes();

		console.log(`Applied ${changes.length} English UI string improvements + 5 binary patches to ${fwPath}:`);
		console.log('--------------------------------------------------------------------');
		for (const c of changes) {
			console.log(`[${String(c.id).padStart(3)}] ${JSON.stringify(c.before).padEnd(30)} -> ${JSON.stringify(c.after)}`);
		}
		console.log('--------------------------------------------------------------------');
		const outData = strExt.getFirmwareData();
		const crc = updateFirmwareCrc32(outData);
		fs.writeFileSync(outFwPath, outData);
		console.log(`Saved localized & optimized firmware to: ${outFwPath} (Rockchip CRC32: 0x${crc.toString(16)})`);
		break;
	}

	case 'set-string': {
		const id = Number(args[1]);
		const newText = args[2];
		const outFwPath = args[3] || path.resolve(process.cwd(), 'HIFIEC39_FIXED.IMG');
		if (Number.isNaN(id) || newText === undefined) {
			console.error('Usage: bun run cli set-string <id> "<new_text>" [output_firmware.img]');
			process.exit(1);
		}
		const sourcePath = fs.existsSync(outFwPath) ? outFwPath : 'default';
		const { data: fwData } = loadFirmware(sourcePath);
		const strExt = new StringExtractor(fwData);
		const before = strExt.listStrings(2)[id]?.text;
		strExt.replaceString(id, newText, 2);
		const outData = strExt.getFirmwareData();
		const crc = updateFirmwareCrc32(outData);
		fs.writeFileSync(outFwPath, outData);
		console.log(`Updated string [${id}]: ${JSON.stringify(before)} -> ${JSON.stringify(newText)} in ${outFwPath} (CRC32: 0x${crc.toString(16)})`);
		break;
	}

	case 'deploy': {
		const fwPath = args[1];
		if (!fwPath || !fs.existsSync(fwPath)) {
			console.error('Usage: bun run cli deploy <modified_firmware.img>');
			process.exit(1);
		}
		const fwData = new Uint8Array(fs.readFileSync(fwPath));
		const storedCrc = readStoredFirmwareCrc32(fwData);
		const calcCrc = computeFirmwareCrc32(fwData);
		if (storedCrc !== calcCrc) {
			console.log(`Updating Rockchip CRC32 trailer (0x${storedCrc.toString(16)} -> 0x${calcCrc.toString(16)})...`);
			updateFirmwareCrc32(fwData);
			fs.writeFileSync(fwPath, fwData);
		} else {
			console.log(`Verified Rockchip CRC32 trailer: 0x${calcCrc.toString(16)} (VALID)`);
		}
		let mountPoint = '/run/media/banglc/ECHO MINI';
		if (!fs.existsSync(mountPoint)) {
			console.log('Mounting Echo Mini internal storage (/dev/sdb1)...');
			execSync('udisksctl mount -b /dev/sdb1', { stdio: 'inherit' });
		}
		const targetFile = path.join(mountPoint, 'HIFIEC39.IMG');
		console.log(`Copying ${fwPath} -> ${targetFile}...`);
		fs.copyFileSync(fwPath, targetFile);
		console.log('Syncing filesystems...');
		execSync('sync', { stdio: 'inherit' });
		console.log('Unmounting Echo Mini internal storage (/dev/sdb1)...');
		execSync('udisksctl unmount -b /dev/sdb1', { stdio: 'inherit' });
		console.log('Done! Unplug the USB cable (and remove microSD if inserted) to flash the Echo Mini.');
		break;
	}

	default:
		console.error(`Unknown command: ${command}`);
		printHelp();
		process.exit(1);
}

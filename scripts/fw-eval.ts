#!/usr/bin/env bun
/**
 * Firmware Hex Browser, Thumb-2 Compiler/Disassembler & Binary Evaluator
 *
 * Commands:
 *   bun run scripts/fw-eval.ts modules [imgPath]
 *   bun run scripts/fw-eval.ts browse <imgPath> <offsetOrModVma> [byteLen]
 *   bun run scripts/fw-eval.ts asm <vma> <mnemonic...>
 *   bun run scripts/fw-eval.ts disasm <vma> <hexBytes>
 *   bun run scripts/fw-eval.ts diff <imgA> <imgB>
 *   bun run scripts/fw-eval.ts eval [stockImgPath] [targetImgPath]
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { StringExtractor } from '../src/lib/rse/extractors/string-extractor.js';
import { computeFirmwareCrc32, readStoredFirmwareCrc32 } from '../src/lib/rse/utils/crc.js';

export interface ModuleEntry {
	id: number;
	codeLma: number;
	codeVma: number;
	codeSize: number;
	codeFileOff: number;
	dataLma: number;
	dataVma: number;
	dataSize: number;
	dataFileOff: number;
	bssVma: number;
	bssSize: number;
}

const COND_NAMES = [
	'eq', 'ne', 'cs', 'cc', 'mi', 'pl', 'vs', 'vc',
	'hi', 'ls', 'ge', 'lt', 'gt', 'le', '', 'nv'
];

export function parseModuleTable(data: Uint8Array): ModuleEntry[] {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const baseVma = view.getUint32(0x0200, true);
	const count = view.getUint32(0x0204, true);
	const modules: ModuleEntry[] = [];
	if (baseVma !== 0x03050000 || count > 128) {
		return modules;
	}
	for (let i = 0; i < count; i++) {
		const off = 0x0208 + i * 32;
		const codeLma = view.getUint32(off + 0, true);
		const codeVma = view.getUint32(off + 4, true);
		const codeSize = view.getUint32(off + 8, true);
		const dataLma = view.getUint32(off + 12, true);
		const dataVma = view.getUint32(off + 16, true);
		const dataSize = view.getUint32(off + 20, true);
		const bssVma = view.getUint32(off + 24, true);
		const bssSize = view.getUint32(off + 28, true);

		const codeFileOff = codeLma >= 0x03050000 ? codeLma - 0x03050000 + 0x0200 : codeLma;
		const dataFileOff = dataLma >= 0x03050000 ? dataLma - 0x03050000 + 0x0200 : dataLma;
		const effectiveCodeSize = i === 0 && dataFileOff > codeFileOff ? dataFileOff - codeFileOff : codeSize;

		modules.push({
			id: i,
			codeLma,
			codeVma,
			codeSize: effectiveCodeSize,
			codeFileOff,
			dataLma,
			dataVma,
			dataSize,
			dataFileOff,
			bssVma,
			bssSize
		});
	}
	return modules;
}

/**
 * Maps a file offset in HIFIEC*.IMG to (moduleId, vma, section)
 */
export function fileOffsetToVma(
	modules: ModuleEntry[],
	fileOff: number
): { modId: number; vma: number; section: 'code' | 'data' } | null {
	for (const m of modules) {
		if (m.codeSize > 0 && fileOff >= m.codeFileOff && fileOff < m.codeFileOff + m.codeSize) {
			return { modId: m.id, vma: m.codeVma + (fileOff - m.codeFileOff), section: 'code' };
		}
		if (m.dataSize > 0 && fileOff >= m.dataFileOff && fileOff < m.dataFileOff + m.dataSize) {
			return { modId: m.id, vma: m.dataVma + (fileOff - m.dataFileOff), section: 'data' };
		}
	}
	return null;
}

/**
 * Maps a VMA (optionally scoped to a specific module ID) to a file offset
 */
export function vmaToFileOffset(
	modules: ModuleEntry[],
	vma: number,
	modId?: number
): { fileOff: number; modId: number; section: 'code' | 'data' } | null {
	for (const m of modules) {
		if (modId !== undefined && m.id !== modId) continue;
		if (m.codeSize > 0 && vma >= m.codeVma && vma < m.codeVma + m.codeSize) {
			return { fileOff: m.codeFileOff + (vma - m.codeVma), modId: m.id, section: 'code' };
		}
		if (m.dataSize > 0 && vma >= m.dataVma && vma < m.dataVma + m.dataSize) {
			return { fileOff: m.dataFileOff + (vma - m.dataVma), modId: m.id, section: 'data' };
		}
	}
	return null;
}

/**
 * Decode a single Thumb / Thumb-2 instruction at `pos` (with virtual address `pc`)
 */
export function decodeThumbInstruction(
	buf: Uint8Array,
	pos: number,
	pc: number,
	fullImageForLiterals?: { data: Uint8Array; fileOffBase: number }
): { size: 2 | 4; text: string; hex: string } {
	const hw1 = buf[pos] | (buf[pos + 1] << 8);
	const is32Bit = (hw1 & 0xe000) === 0xe000 && (hw1 & 0x1800) !== 0x0000;

	if (is32Bit && pos + 3 < buf.length) {
		const hw2 = buf[pos + 2] | (buf[pos + 3] << 8);
		const hex = `${hw1.toString(16).padStart(4, '0')} ${hw2.toString(16).padStart(4, '0')}`;

		// BL <label> (11110 S imm10 : 11 J1 1 J2 imm11)
		if ((hw1 & 0xf800) === 0xf000 && (hw2 & 0xd000) === 0xd000) {
			const S = (hw1 >> 10) & 1;
			const imm10 = hw1 & 0x3ff;
			const J1 = (hw2 >> 13) & 1;
			const J2 = (hw2 >> 11) & 1;
			const imm11 = hw2 & 0x7ff;
			const I1 = ~(J1 ^ S) & 1;
			const I2 = ~(J2 ^ S) & 1;
			let offset = (S << 24) | (I1 << 23) | (I2 << 22) | (imm10 << 12) | (imm11 << 1);
			if (S) offset |= ~0x1ffffff;
			const target = (pc + 4 + offset) >>> 0;
			return { size: 4, hex, text: `bl 0x${target.toString(16)}` };
		}

		// B.W <label> unconditional (11110 S imm10 : 10 J1 1 J2 imm11)
		if ((hw1 & 0xf800) === 0xf000 && (hw2 & 0xd000) === 0x9000) {
			const S = (hw1 >> 10) & 1;
			const imm10 = hw1 & 0x3ff;
			const J1 = (hw2 >> 13) & 1;
			const J2 = (hw2 >> 11) & 1;
			const imm11 = hw2 & 0x7ff;
			const I1 = ~(J1 ^ S) & 1;
			const I2 = ~(J2 ^ S) & 1;
			let offset = (S << 24) | (I1 << 23) | (I2 << 22) | (imm10 << 12) | (imm11 << 1);
			if (S) offset |= ~0x1ffffff;
			const target = (pc + 4 + offset) >>> 0;
			return { size: 4, hex, text: `b.w 0x${target.toString(16)}` };
		}

		// B<cc>.W <label> conditional (11110 S cond4 imm6 : 10 J1 0 J2 imm11)
		if ((hw1 & 0xf800) === 0xf000 && (hw2 & 0xd000) === 0x8000 && ((hw1 >> 6) & 0xe) !== 0xe) {
			const S = (hw1 >> 10) & 1;
			const cond = (hw1 >> 6) & 0xf;
			const imm6 = hw1 & 0x3f;
			const J1 = (hw2 >> 13) & 1;
			const J2 = (hw2 >> 11) & 1;
			const imm11 = hw2 & 0x7ff;
			let offset = (S << 20) | (J2 << 19) | (J1 << 18) | (imm6 << 12) | (imm11 << 1);
			if (S) offset |= ~0x1fffff;
			const target = (pc + 4 + offset) >>> 0;
			return { size: 4, hex, text: `b${COND_NAMES[cond]}.w 0x${target.toString(16)}` };
		}

		// PUSH.W / STMDB sp!, {...}
		if (hw1 === 0xe92d) {
			return { size: 4, hex, text: `stmdb sp!, {mask=0x${hw2.toString(16)}}` };
		}
		// POP.W / LDMIA.W sp!, {...}
		if (hw1 === 0xe8bd) {
			return { size: 4, hex, text: `ldmia.w sp!, {mask=0x${hw2.toString(16)}}` };
		}

		// LDR.W Rt, [Rn, #imm12] (0xF8D0..0xF8DF)
		if ((hw1 & 0xfff0) === 0xf8d0) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const imm12 = hw2 & 0xfff;
			return { size: 4, hex, text: `ldr.w r${rt}, [r${rn}, #${imm12}]` };
		}
		// LDRH.W Rt, [Rn, #imm12] (0xF8B0..0xF8BF)
		if ((hw1 & 0xfff0) === 0xf8b0) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const imm12 = hw2 & 0xfff;
			return { size: 4, hex, text: `ldrh.w r${rt}, [r${rn}, #${imm12}]` };
		}
		// LDRB.W Rt, [Rn, #imm12] (0xF890..0xF89F)
		if ((hw1 & 0xfff0) === 0xf890) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const imm12 = hw2 & 0xfff;
			return { size: 4, hex, text: `ldrb.w r${rt}, [r${rn}, #${imm12}]` };
		}
		// STR.W Rt, [Rn, #imm12] (0xF8C0..0xF8CF)
		if ((hw1 & 0xfff0) === 0xf8c0) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const imm12 = hw2 & 0xfff;
			return { size: 4, hex, text: `str.w r${rt}, [r${rn}, #${imm12}]` };
		}
		// STRH.W Rt, [Rn, #imm12] (0xF8A0..0xF8AF)
		if ((hw1 & 0xfff0) === 0xf8a0) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const imm12 = hw2 & 0xfff;
			return { size: 4, hex, text: `strh.w r${rt}, [r${rn}, #${imm12}]` };
		}
		// STRB.W Rt, [Rn, #imm12] (0xF880..0xF88F)
		if ((hw1 & 0xfff0) === 0xf880) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const imm12 = hw2 & 0xfff;
			return { size: 4, hex, text: `strb.w r${rt}, [r${rn}, #${imm12}]` };
		}
		// LDRH.W Rt, [Rn, Rm, lsl #imm2] (0xF830..0xF83F)
		if ((hw1 & 0xfff0) === 0xf830 && (hw2 & 0x0fc0) === 0x0000) {
			const rn = hw1 & 0xf;
			const rt = (hw2 >> 12) & 0xf;
			const rm = hw2 & 0xf;
			const shift = (hw2 >> 4) & 3;
			return { size: 4, hex, text: `ldrh.w r${rt}, [r${rn}, r${rm}, lsl #${shift}]` };
		}
		// ThumbExpandImm helper for modified immediate 32-bit data processing
		const decodeModImm = (): number => {
			const i = (hw1 >> 10) & 1;
			const imm3 = (hw2 >> 12) & 7;
			const imm8 = hw2 & 0xff;
			const imm12 = (i << 11) | (imm3 << 8) | imm8;
			if ((imm12 >> 10) === 0) {
				switch ((imm12 >> 8) & 3) {
					case 0: return imm8;
					case 1: return (imm8 << 16) | imm8;
					case 2: return (imm8 << 24) | (imm8 << 8);
					case 3: return (imm8 << 24) | (imm8 << 16) | (imm8 << 8) | imm8;
				}
			}
			const unrot = 0x80 | (imm8 & 0x7f);
			const rot = (imm12 >> 7) & 0x1f;
			return ((unrot >>> rot) | (unrot << (32 - rot))) >>> 0;
		};
		// CMP.W Rn, #mod_imm (0xF1B0..0xF1BF / 0xF5B0..0xF5BF with Rd=0xF)
		if ((hw1 & 0xfbf0) === 0xf1b0 && ((hw2 >> 8) & 0xf) === 0xf) {
			const rn = hw1 & 0xf;
			return { size: 4, hex, text: `cmp.w r${rn}, #${decodeModImm()}` };
		}
		// MOV(S).W Rd, #mod_imm (0xF04F / 0xF05F / 0xF44F / 0xF45F)
		if ((hw1 & 0xfbef) === 0xf04f) {
			const s = (hw1 >> 4) & 1 ? 's' : '';
			const rd = (hw2 >> 8) & 0xf;
			return { size: 4, hex, text: `mov${s}.w r${rd}, #${decodeModImm()}` };
		}
		// ADDW Rd, Rn, #imm12 (0xF200..0xF20F / 0xF600..0xF60F) or ADD.W Rd, Rn, #mod_imm (0xF100..0xF11F)
		if ((hw1 & 0xfbf0) === 0xf200 && (hw2 & 0x8000) === 0) {
			const rn = hw1 & 0xf;
			const rd = (hw2 >> 8) & 0xf;
			const i = (hw1 >> 10) & 1;
			const imm3 = (hw2 >> 12) & 7;
			const imm8 = hw2 & 0xff;
			const imm12 = (i << 11) | (imm3 << 8) | imm8;
			return { size: 4, hex, text: `addw r${rd}, r${rn}, #${imm12}` };
		}
		if ((hw1 & 0xfbe0) === 0xf100 && (hw2 & 0x8000) === 0) {
			const s = (hw1 >> 4) & 1 ? 's' : '';
			const rn = hw1 & 0xf;
			const rd = (hw2 >> 8) & 0xf;
			return { size: 4, hex, text: `add${s}.w r${rd}, r${rn}, #${decodeModImm()}` };
		}

		return { size: 4, hex, text: `.inst.w 0x${hw1.toString(16).padStart(4, '0')}${hw2.toString(16).padStart(4, '0')}` };
	}

	// 16-bit Thumb instructions
	const hex = hw1.toString(16).padStart(4, '0');

	if (hw1 === 0xbf00) return { size: 2, hex, text: 'nop' };
	// CBZ / CBNZ Rn, <label> (0xB100..0xB1FF, 0xB300..0xB3FF, 0xB900..0xB9FF, 0xBB00..0xBBFF)
	if ((hw1 & 0xf500) === 0xb100) {
		const op = (hw1 >> 11) & 1 ? 'cbnz' : 'cbz';
		const i = (hw1 >> 9) & 1;
		const imm5 = (hw1 >> 3) & 0x1f;
		const rn = hw1 & 7;
		const imm = (i << 6) | (imm5 << 1);
		const target = (pc + 4 + imm) >>> 0;
		return { size: 2, hex, text: `${op} r${rn}, 0x${target.toString(16)}` };
	}
	if ((hw1 & 0xff00) === 0xbf00) {
		const firstcond = (hw1 >> 4) & 0xf;
		const mask = hw1 & 0xf;
		return { size: 2, hex, text: `it(mask=0x${mask.toString(16)}) ${COND_NAMES[firstcond]}` };
	}
	// B<cc>.N (0xD000..0xDDFF)
	if ((hw1 & 0xf000) === 0xd000 && (hw1 & 0x0f00) < 0x0e00) {
		const cond = (hw1 >> 8) & 0xf;
		let imm8 = hw1 & 0xff;
		if (imm8 & 0x80) imm8 -= 0x100;
		const target = (pc + 4 + (imm8 << 1)) >>> 0;
		return { size: 2, hex, text: `b${COND_NAMES[cond]}.n 0x${target.toString(16)}` };
	}
	// B.N (0xE000..0xE7FF)
	if ((hw1 & 0xf800) === 0xe000) {
		let imm11 = hw1 & 0x7ff;
		if (imm11 & 0x400) imm11 -= 0x800;
		const target = (pc + 4 + (imm11 << 1)) >>> 0;
		return { size: 2, hex, text: `b.n 0x${target.toString(16)}` };
	}
	// LDR Rt, [pc, #imm8*4] (0x4800..0x4FFF)
	if ((hw1 & 0xf800) === 0x4800) {
		const rt = (hw1 >> 8) & 7;
		const imm = (hw1 & 0xff) * 4;
		const litVma = ((pc + 4) & ~3) + imm;
		let valComment = '';
		if (fullImageForLiterals) {
			const litFileOff = fullImageForLiterals.fileOffBase + (litVma - pc);
			if (litFileOff >= 0 && litFileOff + 4 <= fullImageForLiterals.data.length) {
				const dv = new DataView(
					fullImageForLiterals.data.buffer,
					fullImageForLiterals.data.byteOffset + litFileOff,
					4
				);
				const val = dv.getUint32(0, true);
				valComment = ` ; [0x${litVma.toString(16)}] = 0x${val.toString(16).padStart(8, '0')}`;
			}
		}
		return { size: 2, hex, text: `ldr r${rt}, [pc, #${imm}]${valComment}` };
	}
	// MOVS Rd, #imm8 (0x2000..0x27FF)
	if ((hw1 & 0xf800) === 0x2000) {
		const rd = (hw1 >> 8) & 7;
		const imm8 = hw1 & 0xff;
		return { size: 2, hex, text: `movs r${rd}, #${imm8}` };
	}
	// CMP Rn, #imm8 (0x2800..0x2FFF)
	if ((hw1 & 0xf800) === 0x2800) {
		const rn = (hw1 >> 8) & 7;
		const imm8 = hw1 & 0xff;
		return { size: 2, hex, text: `cmp r${rn}, #${imm8}` };
	}
	// ADDS Rd, Rn, #imm3 (0x1C00..0x1DFF)
	if ((hw1 & 0xfe00) === 0x1c00) {
		const imm3 = (hw1 >> 6) & 7;
		const rn = (hw1 >> 3) & 7;
		const rd = hw1 & 7;
		return { size: 2, hex, text: `adds r${rd}, r${rn}, #${imm3}` };
	}
	// SUBS Rd, Rn, #imm3 (0x1E00..0x1FFF)
	if ((hw1 & 0xfe00) === 0x1e00) {
		const imm3 = (hw1 >> 6) & 7;
		const rn = (hw1 >> 3) & 7;
		const rd = hw1 & 7;
		return { size: 2, hex, text: `subs r${rd}, r${rn}, #${imm3}` };
	}
	// ADDS Rd, #imm8 (0x3000..0x37FF)
	if ((hw1 & 0xf800) === 0x3000) {
		const rd = (hw1 >> 8) & 7;
		const imm8 = hw1 & 0xff;
		return { size: 2, hex, text: `adds r${rd}, #${imm8}` };
	}
	// SUBS Rd, #imm8 (0x3800..0x3FFF)
	if ((hw1 & 0xf800) === 0x3800) {
		const rd = (hw1 >> 8) & 7;
		const imm8 = hw1 & 0xff;
		return { size: 2, hex, text: `subs r${rd}, #${imm8}` };
	}
	// LDR Rt, [Rn, #imm5*4] (0x6800..0x6FFF)
	if ((hw1 & 0xf800) === 0x6800) {
		const imm = ((hw1 >> 6) & 0x1f) * 4;
		const rn = (hw1 >> 3) & 7;
		const rt = hw1 & 7;
		return { size: 2, hex, text: `ldr r${rt}, [r${rn}, #${imm}]` };
	}
	// STR Rt, [Rn, #imm5*4] (0x6000..0x67FF)
	if ((hw1 & 0xf800) === 0x6000) {
		const imm = ((hw1 >> 6) & 0x1f) * 4;
		const rn = (hw1 >> 3) & 7;
		const rt = hw1 & 7;
		return { size: 2, hex, text: `str r${rt}, [r${rn}, #${imm}]` };
	}
	// LDRB Rt, [Rn, #imm5] (0x7800..0x7FFF)
	if ((hw1 & 0xf800) === 0x7800) {
		const imm = (hw1 >> 6) & 0x1f;
		const rn = (hw1 >> 3) & 7;
		const rt = hw1 & 7;
		return { size: 2, hex, text: `ldrb r${rt}, [r${rn}, #${imm}]` };
	}
	// STRB Rt, [Rn, #imm5] (0x7000..0x77FF)
	if ((hw1 & 0xf800) === 0x7000) {
		const imm = (hw1 >> 6) & 0x1f;
		const rn = (hw1 >> 3) & 7;
		const rt = hw1 & 7;
		return { size: 2, hex, text: `strb r${rt}, [r${rn}, #${imm}]` };
	}
	// LDRH Rt, [Rn, #imm5*2] (0x8800..0x8FFF)
	if ((hw1 & 0xf800) === 0x8800) {
		const imm = ((hw1 >> 6) & 0x1f) * 2;
		const rn = (hw1 >> 3) & 7;
		const rt = hw1 & 7;
		return { size: 2, hex, text: `ldrh r${rt}, [r${rn}, #${imm}]` };
	}
	// STRH Rt, [Rn, #imm5*2] (0x8000..0x87FF)
	if ((hw1 & 0xf800) === 0x8000) {
		const imm = ((hw1 >> 6) & 0x1f) * 2;
		const rn = (hw1 >> 3) & 7;
		const rt = hw1 & 7;
		return { size: 2, hex, text: `strh r${rt}, [r${rn}, #${imm}]` };
	}
	// MOV Rd, Rm (0x4600..0x46FF)
	if ((hw1 & 0xff00) === 0x4600) {
		const rd = (hw1 & 7) | ((hw1 >> 4) & 8);
		const rm = (hw1 >> 3) & 0xf;
		return { size: 2, hex, text: `mov r${rd}, r${rm}` };
	}
	// CMP Rn, Rm (0x4280..0x42BF)
	if ((hw1 & 0xffc0) === 0x4280) {
		const rn = hw1 & 7;
		const rm = (hw1 >> 3) & 7;
		return { size: 2, hex, text: `cmp r${rn}, r${rm}` };
	}
	// SUBS Rd, Rn, Rm (0x1A00..0x1BFF)
	if ((hw1 & 0xfe00) === 0x1a00) {
		const rm = (hw1 >> 6) & 7;
		const rn = (hw1 >> 3) & 7;
		const rd = hw1 & 7;
		return { size: 2, hex, text: `subs r${rd}, r${rn}, r${rm}` };
	}
	// BX Rm (0x4700..0x477F)
	if ((hw1 & 0xff80) === 0x4700) {
		const rm = (hw1 >> 3) & 0xf;
		return { size: 2, hex, text: `bx r${rm}` };
	}

	return { size: 2, hex, text: `.short 0x${hex}` };
}

/**
 * Encode Thumb / Thumb-2 instructions at a given PC into raw little-endian bytes
 */
export function encodeThumbInstruction(pc: number, mnemonic: string): Uint8Array {
	const clean = mnemonic.trim().replace(/\s+/g, ' ');
	const lower = clean.toLowerCase();

	if (lower === 'nop') {
		return new Uint8Array([0x00, 0xbf]);
	}

	// bl <target>
	if (lower.startsWith('bl ')) {
		const target = Number.parseInt(lower.slice(3).trim(), 16);
		const offset = target - (pc + 4);
		if (offset & 1) throw new Error(`Unaligned BL target 0x${target.toString(16)}`);
		const S = offset < 0 ? 1 : 0;
		const imm25 = offset & 0x1ffffff;
		const I1 = (imm25 >> 23) & 1;
		const I2 = (imm25 >> 22) & 1;
		const J1 = (~I1 ^ S) & 1;
		const J2 = (~I2 ^ S) & 1;
		const imm10 = (imm25 >> 12) & 0x3ff;
		const imm11 = (imm25 >> 1) & 0x7ff;
		const hw1 = 0xf000 | (S << 10) | imm10;
		const hw2 = 0xd000 | (J1 << 13) | (J2 << 11) | imm11;
		return new Uint8Array([hw1 & 0xff, (hw1 >> 8) & 0xff, hw2 & 0xff, (hw2 >> 8) & 0xff]);
	}

	// b.w <target>
	if (lower.startsWith('b.w ')) {
		const target = Number.parseInt(lower.slice(4).trim(), 16);
		const offset = target - (pc + 4);
		const S = offset < 0 ? 1 : 0;
		const imm25 = offset & 0x1ffffff;
		const I1 = (imm25 >> 23) & 1;
		const I2 = (imm25 >> 22) & 1;
		const J1 = (~I1 ^ S) & 1;
		const J2 = (~I2 ^ S) & 1;
		const imm10 = (imm25 >> 12) & 0x3ff;
		const imm11 = (imm25 >> 1) & 0x7ff;
		const hw1 = 0xf000 | (S << 10) | imm10;
		const hw2 = 0x9000 | (J1 << 13) | (J2 << 11) | imm11;
		return new Uint8Array([hw1 & 0xff, (hw1 >> 8) & 0xff, hw2 & 0xff, (hw2 >> 8) & 0xff]);
	}

	// b.n <target>
	if (lower.startsWith('b.n ')) {
		const target = Number.parseInt(lower.slice(4).trim(), 16);
		const offset = (target - (pc + 4)) >> 1;
		if (offset < -1024 || offset > 1023) {
			throw new Error(`b.n target out of range: offset=${offset * 2}`);
		}
		const hw = 0xe000 | (offset & 0x7ff);
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// b<cc>.n <target>
	const bccMatch = lower.match(/^b([a-z]{2})\.n\s+(0x[0-9a-f]+|\d+)$/);
	if (bccMatch) {
		const cond = COND_NAMES.indexOf(bccMatch[1]);
		if (cond < 0 || cond >= 14) throw new Error(`Unknown condition: ${bccMatch[1]}`);
		const target = Number.parseInt(bccMatch[2], 16);
		const offset = (target - (pc + 4)) >> 1;
		if (offset < -128 || offset > 127) {
			throw new Error(`b${bccMatch[1]}.n target out of range: offset=${offset * 2}`);
		}
		const hw = 0xd000 | (cond << 8) | (offset & 0xff);
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// ldr rRt, [rRn, #imm]
	const ldrMatch = lower.match(/^ldr\s+r([0-7]),\s*\[r([0-7]),\s*#(\d+)\]$/);
	if (ldrMatch) {
		const rt = Number(ldrMatch[1]);
		const rn = Number(ldrMatch[2]);
		const imm = Number(ldrMatch[3]);
		if (imm % 4 !== 0 || imm / 4 > 31) throw new Error(`Invalid 16-bit ldr imm: ${imm}`);
		const hw = 0x6800 | ((imm / 4) << 6) | (rn << 3) | rt;
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// strb(eq|ne)? rRt, [rRn, #imm]
	const strbMatch = lower.match(/^strb(?:[a-z]{2})?\s+r([0-7]),\s*\[r([0-7]),\s*#(\d+)\]$/);
	if (strbMatch) {
		const rt = Number(strbMatch[1]);
		const rn = Number(strbMatch[2]);
		const imm = Number(strbMatch[3]);
		if (imm > 31) throw new Error(`Invalid 16-bit strb imm: ${imm}`);
		const hw = 0x7000 | (imm << 6) | (rn << 3) | rt;
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// adds rRd, rRn, #imm3
	const adds3Match = lower.match(/^adds\s+r([0-7]),\s*r([0-7]),\s*#(\d+)$/);
	if (adds3Match) {
		const rd = Number(adds3Match[1]);
		const rn = Number(adds3Match[2]);
		const imm3 = Number(adds3Match[3]);
		if (imm3 > 7) throw new Error(`Invalid imm3: ${imm3}`);
		const hw = 0x1c00 | (imm3 << 6) | (rn << 3) | rd;
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// movs rRd, #imm8
	const movsMatch = lower.match(/^movs\s+r([0-7]),\s*#(\d+|0x[0-9a-f]+)$/);
	if (movsMatch) {
		const rd = Number(movsMatch[1]);
		const imm8 = Number(movsMatch[2]);
		const hw = 0x2000 | (rd << 8) | (imm8 & 0xff);
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// cmp rRn, #imm8
	const cmpMatch = lower.match(/^cmp\s+r([0-7]),\s*#(\d+|0x[0-9a-f]+)$/);
	if (cmpMatch) {
		const rn = Number(cmpMatch[1]);
		const imm8 = Number(cmpMatch[2]);
		const hw = 0x2800 | (rn << 8) | (imm8 & 0xff);
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// subs rRd, #imm8
	const subs8Match = lower.match(/^subs\s+r([0-7]),\s*#(\d+|0x[0-9a-f]+)$/);
	if (subs8Match) {
		const rd = Number(subs8Match[1]);
		const imm8 = Number(subs8Match[2]);
		const hw = 0x3800 | (rd << 8) | (imm8 & 0xff);
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// sub(s|<cc>)? rRd, rRn, rRm (0x1A00)
	const subRegMatch = lower.match(/^sub(?:s|[a-z]{2})?\s+r([0-7]),\s*r([0-7]),\s*r([0-7])$/);
	if (subRegMatch) {
		const rd = Number(subRegMatch[1]);
		const rn = Number(subRegMatch[2]);
		const rm = Number(subRegMatch[3]);
		const hw = 0x1a00 | (rm << 6) | (rn << 3) | rd;
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// mov rRd, rRm (0x4600)
	const movRegMatch = lower.match(/^mov\s+r(\d+),\s*r(\d+)$/);
	if (movRegMatch) {
		const rd = Number(movRegMatch[1]);
		const rm = Number(movRegMatch[2]);
		const dBit = (rd >> 3) & 1;
		const hw = 0x4600 | (dBit << 7) | ((rm & 0xf) << 3) | (rd & 7);
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	// it <cond>
	const itMatch = lower.match(/^it\s+([a-z]{2})$/);
	if (itMatch) {
		const cond = COND_NAMES.indexOf(itMatch[1]);
		if (cond < 0) throw new Error(`Invalid IT cond: ${itMatch[1]}`);
		const hw = 0xbf00 | (cond << 4) | 0x8;
		return new Uint8Array([hw & 0xff, (hw >> 8) & 0xff]);
	}

	throw new Error(`Unsupported mnemonic in lightweight encoder: "${mnemonic}"`);
}

export function computeTailChecksum(data: Uint8Array): { stored: number; computed: number; valid: boolean } {
	const stored = readStoredFirmwareCrc32(data);
	const computed = computeFirmwareCrc32(data);
	return { stored, computed, valid: stored === computed };
}

function resolveAddressArg(modules: ModuleEntry[], arg: string): { fileOff: number; vma: number; modId: number } {
	const modPrefix = arg.match(/^mod(\d+):(0x[0-9a-fA-F]+)$/);
	if (modPrefix) {
		const modId = Number(modPrefix[1]);
		const vma = Number.parseInt(modPrefix[2], 16) & ~1;
		const res = vmaToFileOffset(modules, vma, modId);
		if (!res) throw new Error(`VMA 0x${vma.toString(16)} not in Mod ${modId}`);
		return { fileOff: res.fileOff, vma, modId };
	}
	const val = Number.parseInt(arg, 16);
	if (val >= 0x03000000) {
		const vma = val & ~1;
		const res = vmaToFileOffset(modules, vma);
		if (!res) throw new Error(`Could not resolve VMA 0x${vma.toString(16)} to file offset`);
		return { fileOff: res.fileOff, vma, modId: res.modId };
	}
	const mapped = fileOffsetToVma(modules, val);
	return {
		fileOff: val,
		vma: mapped ? mapped.vma : val,
		modId: mapped ? mapped.modId : -1
	};
}

// CLI entrypoint
if (import.meta.main) {
	const [cmd, ...args] = process.argv.slice(2);

	if (cmd === 'modules') {
		const imgPath = args[0] || '/run/media/banglc/work/projects/vinai/P-004/HIFIEC39.IMG';
		const data = new Uint8Array(readFileSync(imgPath));
		const mods = parseModuleTable(data);
		console.log(`Parsed ${mods.length} RKnanoFW modules from ${imgPath}:`);
		for (const m of mods) {
			if (m.codeSize === 0 && m.dataSize === 0) continue;
			console.log(
				`  Mod ${m.id.toString().padStart(2, ' ')}: ` +
					`code foff=0x${m.codeFileOff.toString(16).padStart(6, '0')}..0x${(m.codeFileOff + m.codeSize).toString(16).padStart(6, '0')} ` +
					`VMA=0x${m.codeVma.toString(16).padStart(8, '0')} (sz=0x${m.codeSize.toString(16).padStart(5, '0')}) | ` +
					`data foff=0x${m.dataFileOff.toString(16).padStart(6, '0')} VMA=0x${m.dataVma.toString(16).padStart(8, '0')} (sz=0x${m.dataSize.toString(16).padStart(5, '0')})`
			);
		}
	} else if (cmd === 'browse') {
		const imgPath = args[0];
		const addrStr = args[1];
		const byteLen = Number(args[2] || 64);
		if (!imgPath || !addrStr) {
			console.error('Usage: bun run scripts/fw-eval.ts browse <imgPath> <offsetOrModVma> [byteLen]');
			process.exit(1);
		}
		const data = new Uint8Array(readFileSync(imgPath));
		const mods = parseModuleTable(data);
		const { fileOff, vma, modId } = resolveAddressArg(mods, addrStr);
		console.log(
			`=== Browsing ${imgPath} @ fileOff=0x${fileOff.toString(16).padStart(6, '0')}, ` +
				`VMA=0x${vma.toString(16).padStart(8, '0')} (Mod ${modId}), len=${byteLen} ===`
		);
		let off = 0;
		const slice = data.subarray(fileOff, fileOff + byteLen);
		while (off < slice.length) {
			const curFileOff = fileOff + off;
			const curVma = vma + off;
			const decoded = decodeThumbInstruction(slice, off, curVma, {
				data,
				fileOffBase: curFileOff
			});
			console.log(
				`  [0x${curFileOff.toString(16).padStart(6, '0')} | 0x${curVma.toString(16).padStart(8, '0')}]  ` +
					`${decoded.hex.padEnd(10, ' ')}  ${decoded.text}`
			);
			off += decoded.size;
		}
	} else if (cmd === 'asm') {
		const vma = Number.parseInt(args[0], 16) & ~1;
		const instrs = args.slice(1).join(' ').split(';').map((s) => s.trim()).filter(Boolean);
		let curPc = vma;
		const chunks: Uint8Array[] = [];
		for (const ins of instrs) {
			const encoded = encodeThumbInstruction(curPc, ins);
			const roundtrip = decodeThumbInstruction(encoded, 0, curPc);
			console.log(
				`  0x${curPc.toString(16).padStart(8, '0')}: ${Array.from(encoded).map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(12, ' ')}  <- "${ins}" (decoded: ${roundtrip.text})`
			);
			chunks.push(encoded);
			curPc += encoded.length;
		}
		const total = new Uint8Array(chunks.reduce((acc, c) => acc + c.length, 0));
		let p = 0;
		for (const c of chunks) {
			total.set(c, p);
			p += c.length;
		}
		console.log(`  Raw bytes: [${Array.from(total).map((b) => `0x${b.toString(16).padStart(2, '0')}`).join(', ')}]`);
	} else if (cmd === 'disasm') {
		const vma = Number.parseInt(args[0], 16) & ~1;
		const hexStr = args.slice(1).join('').replace(/[^0-9a-fA-F]/g, '');
		const bytes = new Uint8Array(hexStr.length / 2);
		for (let i = 0; i < bytes.length; i++) {
			bytes[i] = Number.parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
		}
		let off = 0;
		while (off < bytes.length) {
			const d = decodeThumbInstruction(bytes, off, vma + off);
			console.log(`  0x${(vma + off).toString(16).padStart(8, '0')}: ${d.hex.padEnd(10, ' ')}  ${d.text}`);
			off += d.size;
		}
	} else if (cmd === 'diff') {
		const [pathA, pathB] = args;
		const dataA = new Uint8Array(readFileSync(pathA));
		const dataB = new Uint8Array(readFileSync(pathB));
		const modsA = parseModuleTable(dataA);
		const limit = Math.min(dataA.length, dataB.length, 0x100000);
		let i = 0;
		let hunkCount = 0;
		while (i < limit) {
			if (dataA[i] !== dataB[i]) {
				const start = i & ~1;
				while (i < limit && (dataA[i] !== dataB[i] || (i + 1 < limit && dataA[i + 1] !== dataB[i + 1]))) {
					i++;
				}
				const end = (i + 1) & ~1;
				const mapped = fileOffsetToVma(modsA, start);
				const loc = mapped ? `Mod ${mapped.modId} @ 0x${mapped.vma.toString(16)}` : 'Header/Unmapped';
				console.log(`\nHunk #${++hunkCount}: fileOff 0x${start.toString(16).padStart(6, '0')}..0x${end.toString(16).padStart(6, '0')} (${end - start} bytes) [${loc}]`);
				if (mapped && mapped.section === 'code' && end - start <= 160) {
					console.log('  --- A ---');
					let off = 0;
					const sliceA = dataA.subarray(start, end);
					while (off < sliceA.length) {
						const d = decodeThumbInstruction(sliceA, off, mapped.vma + off, { data: dataA, fileOffBase: start + off });
						console.log(`    0x${(mapped.vma + off).toString(16)}: ${d.hex.padEnd(10, ' ')} ${d.text}`);
						off += d.size;
					}
					console.log('  +++ B +++');
					off = 0;
					const sliceB = dataB.subarray(start, end);
					while (off < sliceB.length) {
						const d = decodeThumbInstruction(sliceB, off, mapped.vma + off, { data: dataB, fileOffBase: start + off });
						console.log(`    0x${(mapped.vma + off).toString(16)}: ${d.hex.padEnd(10, ' ')} ${d.text}`);
						off += d.size;
					}
				}
			} else {
				i++;
			}
		}
	} else if (cmd === 'moddiff') {
		const [pathA, pathB, modIdStr] = args;
		const modId = Number(modIdStr);
		const dataA = new Uint8Array(readFileSync(pathA));
		const dataB = new Uint8Array(readFileSync(pathB));
		const modA = parseModuleTable(dataA).find((m) => m.id === modId);
		const modB = parseModuleTable(dataB).find((m) => m.id === modId);
		if (!modA || !modB) {
			console.error(`Module ${modId} not found`);
			process.exit(1);
		}
		console.log(
			`=== Module ${modId} Comparison ===\n` +
				`  A (${pathA}): foff=0x${modA.codeFileOff.toString(16)} VMA=0x${modA.codeVma.toString(16)} size=0x${modA.codeSize.toString(16)}\n` +
				`  B (${pathB}): foff=0x${modB.codeFileOff.toString(16)} VMA=0x${modB.codeVma.toString(16)} size=0x${modB.codeSize.toString(16)}`
		);
		const sliceA = dataA.subarray(modA.codeFileOff, modA.codeFileOff + modA.codeSize);
		const sliceB = dataB.subarray(modB.codeFileOff, modB.codeFileOff + modB.codeSize);
		const minLen = Math.min(sliceA.length, sliceB.length);
		let diffBytes = 0;
		for (let i = 0; i < minLen; i++) {
			if (sliceA[i] !== sliceB[i]) diffBytes++;
		}
		console.log(`  Size delta: ${sliceB.length - sliceA.length} bytes | Byte differences in overlap: ${diffBytes}`);
		// Find where instruction stream diverges structurally (ignoring BL target and literal pool address shifts)
		const norm = (s: string) =>
			s
				.replace(/0x[0-9a-f]+/g, 'ADDR')
				.replace(/; \[ADDR\] = ADDR/g, '');
		let offA = 0;
		let offB = 0;
		let shown = 0;
		while (offA < sliceA.length && offB < sliceB.length && shown < 12) {
			const dA = decodeThumbInstruction(sliceA, offA, modA.codeVma + offA);
			const dB = decodeThumbInstruction(sliceB, offB, modB.codeVma + offB);
			if (norm(dA.text) !== norm(dB.text)) {
				console.log(
					`  Structural diff @ +0x${offA.toString(16)} (A: 0x${(modA.codeVma + offA).toString(16)} "${dA.text}") vs +0x${offB.toString(16)} (B: 0x${(modB.codeVma + offB).toString(16)} "${dB.text}")`
				);
				shown++;
				// resync if possible within 32 bytes
				let synced = false;
				for (let da = 0; da <= 32 && !synced; da += 2) {
					for (let db = 0; db <= 32 && !synced; db += 2) {
						if (da === 0 && db === 0) continue;
						if (offA + da + 8 < sliceA.length && offB + db + 8 < sliceB.length) {
							const tA1 = decodeThumbInstruction(sliceA, offA + da, modA.codeVma + offA + da);
							const tB1 = decodeThumbInstruction(sliceB, offB + db, modB.codeVma + offB + db);
							const tA2 = decodeThumbInstruction(sliceA, offA + da + tA1.size, modA.codeVma + offA + da + tA1.size);
							const tB2 = decodeThumbInstruction(sliceB, offB + db + tB1.size, modB.codeVma + offB + db + tB1.size);
							if (norm(tA1.text) === norm(tB1.text) && norm(tA2.text) === norm(tB2.text)) {
								offA += da;
								offB += db;
								synced = true;
							}
						}
					}
				}
				if (!synced) {
					offA += dA.size;
					offB += dB.size;
				}
			} else {
				offA += dA.size;
				offB += dB.size;
			}
		}
	} else if (cmd === 'compile') {
		const stockPath = args[0] || '/tmp/echo-mini-firmwares/V3.9.0/ECHO MINI V3.9.0/HIFIEC39.IMG';
		const outPaths = args.slice(1).length
			? args.slice(1)
			: [
					'/run/media/banglc/work/projects/vinai/P-004/HIFIEC39.IMG',
					'/run/media/banglc/work/projects/vinai/P-004/ocean-flame/HIFIEC39_FIXED.IMG'
				];
		const stockData = new Uint8Array(readFileSync(stockPath));
		const extractor = new StringExtractor(new Uint8Array(stockData));
		const ecpatchPath = resolve(import.meta.dir, '../docs/HIFIEC58.ecpatch');
		let ecBytes = 0;
		if (existsSync(ecpatchPath)) {
			ecBytes = extractor.applyEcPatch(new Uint8Array(readFileSync(ecpatchPath)));
		}
		const stringChanges = extractor.applyEnglishFixes();
		const compiled = extractor.getFirmwareData();
		const csum = computeTailChecksum(compiled);
		for (const outPath of outPaths) {
			writeFileSync(outPath, compiled);
			console.log(`  Wrote ${outPath} (CRC32=0x${csum.computed.toString(16).padStart(8, '0')}, valid=${csum.valid})`);
		}
		console.log(`  Compiled ${stringChanges.length} string updates + binary patches + ${ecBytes} ECPATCH1 bytes.`);
	} else if (cmd === 'eval') {
		const stockPath = args[0] || '/tmp/echo-mini-firmwares/V3.9.0/ECHO MINI V3.9.0/HIFIEC39.IMG';
		const targetPath = args[1] || '/run/media/banglc/work/projects/vinai/P-004/HIFIEC39.IMG';
		const stockData = new Uint8Array(readFileSync(stockPath));
		const extractor = new StringExtractor(new Uint8Array(stockData));
		const ecpatchPath = resolve(import.meta.dir, '../docs/HIFIEC58.ecpatch');
		let ecBytes = 0;
		if (existsSync(ecpatchPath)) {
			ecBytes = extractor.applyEcPatch(new Uint8Array(readFileSync(ecpatchPath)));
		}
		const stringChanges = extractor.applyEnglishFixes();
		const compiled = extractor.getFirmwareData();
		const csum = computeTailChecksum(compiled);
		console.log('=== Firmware Compilation & Evaluation Summary ===');
		console.log(`  Stock source:      ${stockPath} (${stockData.length} bytes)`);
		console.log(`  ECPATCH1 applied:  ${ecBytes} bytes`);
		console.log(`  Strings updated:   ${stringChanges.length}`);
		console.log(`  Rockchip CRC32:    0x${csum.computed.toString(16).padStart(8, '0')} (valid=${csum.valid})`);
		if (existsSync(targetPath)) {
			const onDisk = new Uint8Array(readFileSync(targetPath));
			const diskCsum = computeTailChecksum(onDisk);
			let mismatch = 0;
			let codeMismatch = 0;
			for (let i = 0; i < compiled.length; i++) {
				if (compiled[i] !== onDisk[i]) {
					mismatch++;
					if (i < 0x185b0c) codeMismatch++;
				}
			}
			console.log(`  Disk CRC32:        0x${diskCsum.stored.toString(16).padStart(8, '0')} (valid=${diskCsum.valid})`);
			console.log(
				`  Disk comparison:   ${targetPath} -> codeMismatch=${codeMismatch} bytes, totalMismatch=${mismatch} bytes`
			);
		}
		console.log('\n=== Root-Cause Binary Patch Verification ===');
		const patches = [
			{ name: '7h-1. Mod 33 Stock 0x0AE046 Restore (PlayType==99 check)', fileOff: 0x0ae046, vma: 0x030888a6, len: 2 },
			{ name: '7h-2. Mod 33 BuildShuffleTable Bounds Clamp (r5 <= 8192)', fileOff: 0x0abdfa, vma: 0x0308665a, len: 22 },
			{ name: '7i.   Mod 0 ReadDirEntryFromSector Hardware Watchdog Kick', fileOff: 0x031f9e, vma: 0x030587d2, len: 28 },
			{ name: '7j-1. Mod 31 O(1) LocalTrackIndex Calculation on File Click', fileOff: 0x095994, vma: 0x0307b914, len: 6 },
			{ name: '7j-2. Mod 31 O(1) Single-Folder Bypass + DirCluster/DirInfo Cache', fileOff: 0x095bce, vma: 0x0307bb4e, len: 44 },
			{ name: '7j-3. Mod 31 O(1) Same-Track Check via ClickedDirCluster == PlayingDirCluster', fileOff: 0x095c50, vma: 0x0307bbd0, len: 22 },
			{ name: '7j-4. Mod 31 O(1) Audio_Stop (Skip Mod 34 GetGlobleFileNum) + DirInfo Cache', fileOff: 0x095cc0, vma: 0x0307bc40, len: 20 },
			{ name: '7k.   Mod 0 O(1) FindTrackInit Fast Path (Skip Full-Card Walks)', fileOff: 0x037212, vma: 0x0305da46, len: 86 },
			{ name: '7l.   Mod 33 Skip Redundant 0x03088528 Walk on File Browser Entry', fileOff: 0x0adf22, vma: 0x03088782, len: 18 },
			{ name: '7m.   Mod 31 Skip Duplicate Folder Count + Page Load in FileBrowser_Init', fileOff: 0x094498, vma: 0x0307a418, len: 4 },
			{ name: '7n-1. Mod 27 O(1) Back to File Browser (Skip GetGlobleFileNum)', fileOff: 0x089a2a, vma: 0x0307db5a, len: 16 },
			{ name: '7n-2. Mod 31 O(1) InitFileBrowserFromPlayingTrack Fast Path', fileOff: 0x09449c, vma: 0x0307a41c, len: 48 },
			{ name: '7n-3. Mod 31 Preserve Subfolder node[depth] in InitBrowserState', fileOff: 0x0943aa, vma: 0x0307a32a, len: 4 },
			{ name: '7p.   Mod 27 .LRC Lyric Search Skip Redundant CountFilesInDir Pre-Pass', fileOff: 0x0864ec, vma: 0x0307a61c, len: 26 }
		];
		for (const p of patches) {
			console.log(`  [${p.name}] (fileOff=0x${p.fileOff.toString(16).padStart(6, '0')}, VMA=0x${p.vma.toString(16).padStart(8, '0')}):`);
			let off = 0;
			const slice = compiled.subarray(p.fileOff, p.fileOff + p.len);
			while (off < slice.length) {
				const d = decodeThumbInstruction(slice, off, p.vma + off, { data: compiled, fileOffBase: p.fileOff + off });
				console.log(`    0x${(p.vma + off).toString(16)}: ${d.hex.padEnd(10, ' ')} ${d.text}`);
				off += d.size;
			}
		}
	} else {
		console.log('Usage: bun run scripts/fw-eval.ts <modules|browse|asm|disasm|diff|moddiff|compile|eval> ...');
	}
}

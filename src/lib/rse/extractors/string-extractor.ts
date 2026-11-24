/**
 * Firmware Multi-Language String Table Extractor & In-Place Editor (Partition 4)
 *
 * Structure of Partition 4 (pointer at header 0x0f8, size at 0x0fc):
 * - +0x00: u16 languageCount (21 languages on Echo Mini V3.9.0)
 * - +0x02: u32[languageCount] relative offsets from part4Offset to each language block
 * - Each language block contains 453 fixed-size 258-byte (0x102) records:
 *   - Bytes 0..57 (58 bytes): record metadata & linked-list pointers (id, prev, next, 0xff padding)
 *   - Bytes 58..257 (200 bytes): null-terminated UTF-16LE string (max 99 chars + 0x0000), zero-padded
 */

import { BinaryReader } from '../utils/struct.js';
import { updateFirmwareCrc32 } from '../utils/crc.js';

export const STRING_RECORD_STRIDE = 0x102; // 258 bytes per string slot
export const STRING_HEADER_SIZE = 58; // 0x3a bytes header
export const STRING_BUFFER_SIZE = 200; // 200 bytes (up to 99 UTF-16LE chars + NUL)
export const RECORDS_PER_LANGUAGE = 453;

export const LANGUAGE_NAMES: readonly string[] = [
	'zh-CN (简体中文)',
	'zh-TW (繁體中文)',
	'en (English)',
	'ja (日本語)',
	'ko (한글)',
	'fr (Français)',
	'de (Deutsch)',
	'it (Italiano)',
	'es (Español)',
	'pt (Português)',
	'ru (Русский)',
	'sv (Svenska)',
	'th (ภาษาไทย)',
	'pl (Polski)',
	'da (Dansk)',
	'nl (Nederlands)',
	'el (Ελληνικά)',
	'cs (Čeština)',
	'tr (Türkçe)',
	'he (עברית)',
	'ar (العربية)'
];

export interface FirmwareStringEntry {
	readonly id: number;
	readonly offset: number;
	readonly stringOffset: number;
	readonly text: string;
}

/**
 * Curated English localization fixes for Echo Mini V3.9.0 (Language index 2)
 * Replaces awkward literal translations ("Chinglish"), typos, and inconsistent casing
 */
export const ENGLISH_STRING_FIXES: Readonly<Record<number, string>> = {
	1: 'Playback Settings', // "Play Settings" (播放设置) -> "Playback Settings"
	4: 'Favorites', // "My Favorite" (收藏夹) -> "Favorites"
	5: 'E-Book Reader', // "Text/Ebook Reader" -> "E-Book Reader"
	15: 'Theme', // "Style" (主题) -> "Theme"
	16: 'Off (Flat)', // "NOR" -> "Off (Flat)" (consistent with [247] & [419])
	23: 'Custom', // "User-defined" -> "Custom"
	25: 'No Lyrics Found', // "Lyrics File Not Found!" -> "No Lyrics Found"
	28: 'Save Station', // "Add Preset" (保存电台) -> "Save Station"
	29: 'Delete Station', // "Delete Preset" (删除电台) -> "Delete Station"
	30: 'Select Station', // "Select Preset" (选择电台) -> "Select Station"
	31: 'Auto Scan', // "Auto Presets" (自动收台) -> "Auto Scan"
	33: 'FM Record', // "Rec" (FM录音) -> "FM Record"
	34: 'Play Recording', // "Play Back Recording" -> "Play Recording"
	37: 'Play All Recordings', // "Play Back All Recordings" -> "Play All Recordings"
	38: 'Confirm Delete?', // "Delete All?" (是否删除?) -> "Confirm Delete?"
	40: 'Save Station?', // "Confirm Replacement?" (保存该电台？) -> "Save Station?"
	41: 'Delete Station?', // "Confirm Deletion?" (删除该电台？) -> "Delete Station?"
	45: 'Line-In Recording', // "Line In Recording" -> "Line-In Recording"
	47: 'Recording…', // "Recording..." -> "Recording…"
	48: 'Paused…', // "Pausing…" (暂停录音...) -> "Paused…"
	53: 'Internal Storage', // "Flash Memory" -> "Internal Storage"
	54: 'MicroSD Card', // "Mini TF Card" -> "MicroSD Card"
	62: 'Update Firmware?', // "Firmware Update?" -> "Update Firmware?"
	63: 'Connect USB…', // "Connect to USB…" -> "Connect USB…"
	64: 'Restore Factory Defaults?', // "Confirm Restore Defaults?" -> "Restore Factory Defaults?"
	65: 'Format Internal Storage?', // "Confirm Disk Format" -> "Format Internal Storage?"
	66: 'Format MicroSD Card?', // "Confirm TF Card Format?" -> "Format MicroSD Card?"
	68: 'Unsupported Format!', // "File Format Error! [9]" -> "Unsupported Format!"
	69: 'exFAT Not Supported!', // "ExFAT Format Not Supported!" -> "exFAT Not Supported!"
	70: 'No Music Files Found!', // "Music File Not Found!" -> "No Music Files Found!"
	71: 'No Recordings Found!', // "Recording File Not Found!" -> "No Recordings Found!"
	73: 'Delete File?', // "Confirm File Deletion?" -> "Delete File?"
	74: 'Deleting File…', // "Deleting File" (正在删除文件……) -> "Deleting File…"
	77: 'Loading…', // "Loading..." -> "Loading…"
	78: 'E-Book', // "Text File" (电子书) -> "E-Book"
	80: 'C: Internal', // "C:Flash"
	81: 'D: Internal', // "D:Flash"
	82: 'D: MicroSD', // "D:TF Card"
	83: 'E: MicroSD', // "E:TF Card"
	85: 'No MicroSD Card!', // "Card Not Found!" (没有插卡!) -> "No MicroSD Card!"
	94: 'Playlists', // "Playlist Navigation" -> "Playlists"
	95: 'Folders', // "Folder Navigation" -> "Folders"
	96: 'Recordings', // "RECORE FILE" (typo!) -> "Recordings"
	98: 'Update Media Library', // "Media Library Refresh" -> "Update Media Library"
	100: 'Recovering Firmware…', // "Firmware Recovery in Progress…" -> "Recovering Firmware…"
	101: 'Resume Playback', // "Breakpoint player" (断点播放) -> "Resume Playback"
	108: 'Updating Media Library…', // "Media Library Refresh in Progress…" -> "Updating Media Library…"
	109: 'Update Media Library?', // "Confirm Media Library Refresh?" -> "Update Media Library?"
	110: 'Updating Media Library…', // "Refreshing Media Library…" -> "Updating Media Library…"
	112: 'Turning Off Radio…', // "Turn Off Radio" (关闭收音…) -> "Turning Off Radio…"
	116: 'Shutting Down to Load Dictionary…', // "Imminent Shutdown for Dictionary File Loading"
	117: 'Add to Vocabulary?', // "Join List" (加入生词列表？) -> "Add to Vocabulary?"
	118: 'Remove from Vocabulary?', // "Remove List" (移出生词列表？) -> "Remove from Vocabulary?"
	119: 'Vocabulary Cleared', // "List Empty" (生词列表已清空) -> "Vocabulary Cleared"
	121: 'Disconnect Device?', // "Confirm Device Disconnection?" -> "Disconnect Device?"
	122: 'Unpair Device?', // "Confirm Device Deletion?" (删除配对？) -> "Unpair Device?"
	126: 'Connected', // "Connection Successful" -> "Connected"
	127: 'Disconnected', // "Disconnect" (status popup after BT disconnect) -> "Disconnected"
	128: 'Turn On Bluetooth First!', // "Ensure Bluetooth Enabled!"
	129: 'Turn Off Bluetooth First!', // "Ensure Bluetooth Disabled!"
	218: 'Remove from Favorites', // "Remove Like" (移出我喜欢) -> "Remove from Favorites"
	220: 'Eject Before Disconnecting', // "Do Not Disconnect" (断开连接前请先弹出) -> "Eject Before Disconnecting"
	221: 'USB Mode', // "USB mode" (casing) -> "USB Mode"
	222: 'USB Storage Mode', // "USB flash drive mode" -> "USB Storage Mode"
	223: 'USB DAC Mode', // "USB Audio DAC" -> "USB DAC Mode"
	224: 'Defaults Restored!', // "Confirm Restore Defaults?" (恢复系统默认值！) -> "Defaults Restored!"
	226: 'Short: Vol / Double: Track', // "Short press volume" (短按音量，双击切曲)
	227: 'Short: Track / Double: Vol', // "Double click volume" (短按切曲，双击音量)
	228: 'USB DAC Volume', // "UAC Volume" -> "USB DAC Volume"
	229: 'Bluetooth Volume', // "BT Volume" -> "Bluetooth Volume"
	232: 'Playback Settings', // "Play Settings" -> "Playback Settings"
	236: 'Volume Limit', // "Volume limit" (casing) -> "Volume Limit"
	237: 'Play Mode & Skip', // "Loop setting" (parent submenu containing Play Order & Folder Skip) -> "Play Mode & Skip"
	238: 'Play Order', // "Repeat" (child setting for Repeat All/One/Sequential/Shuffle) -> "Play Order"
	240: 'Repeat One', // "Loop Once" (单曲循环 = Repeat One!) -> "Repeat One"
	243: 'Folder Skip', // "Folder Jumping Song" (文件夹跳曲) -> "Folder Skip"
	247: 'Off (Flat)', // "Disabled" (EQ Off) -> "Off (Flat)" (consistent with [16] & [419])
	250: 'Metal', // "Heavy" (重金属 = Heavy Metal) -> "Metal"
	254: 'Custom EQ', // "User Setting" (自定义EQ) -> "Custom EQ"
	255: 'DAC Filter', // "Filter " (trailing space) -> "DAC Filter"
	260: 'NOS (No Oversampling)', // "Oversampling Disabled" (非过采样) -> "NOS (No Oversampling)"
	261: 'Gain', // "Gain Adjustment" -> "Gain"
	264: 'Button Mode', // "Button Switching" (按键切换) -> "Button Mode"
	265: 'Mode A (1x Vol)', // "Mode A" -> "Mode A (1x Vol)"
	266: 'Mode B (1x Skip)', // "Mode B" -> "Mode B (1x Skip)"
	267: 'Mode C (Hold Skip)', // "Mode C" -> "Mode C (Hold Skip)"
	268: 'Volume Button Swap', // "Volume button swap" (音量按键调换) -> "Volume Button Swap"
	269: 'Mode A (L+ / R-)', // "Mode A" -> "Mode A (L+ / R-)"
	270: 'Mode B (L- / R+)', // "Mode B" -> "Mode B (L- / R+)"
	271: 'Lyrics Display', // "Lyrics switch" (歌词开关) -> "Lyrics Display"
	274: 'L/R Balance', // "Channel Balance" (声道平衡) -> "L/R Balance"
	278: 'Japan', // "Japan " (trailing space) -> "Japan"
	280: 'Recording', // "Record Settings" (录音) -> "Recording"
	281: 'Start Recording', // "Recording" (开始录音 = Start Recording!) -> "Start Recording"
	282: 'Recordings', // "Record File" (录音文件) -> "Recordings"
	284: '16-Bit, 128 kbps', // "16 Bits, 128 KBPS"
	285: '16-Bit, 176 kbps', // "16 Bits, 176 KBPS"
	286: '24-Bit, 1536 kbps', // "24 Bits, 1,536 KBPS"
	287: '24-Bit, 2117 kbps', // "24 Bits, 2,117 KBPS"
	288: '24-Bit, 2304 kbps', // "24 Bits 2,304 KBPS"
	294: 'Internal Storage', // "Flash" -> "Internal Storage"
	295: 'MicroSD Card', // "SD Card" -> "MicroSD Card"
	298: 'Bluetooth', // "Bluetooth Toggle" -> "Bluetooth"
	299: 'Enabled', // "Bluetooth Enabled" -> "Enabled"
	300: 'Disabled', // "Bluetooth Disabled" -> "Disabled"
	302: 'Paired Devices', // "Paired" (已配对设备) -> "Paired Devices"
	303: 'Display Settings', // "Backlight Settings" (显示设置) -> "Display Settings"
	305: '5 Seconds', // "15 Seconds" -> "5 Seconds" (paired with 0x556AA 15s -> 5s battery patch)
	311: 'Always On', // "Screen Always On" -> "Always On"
	312: 'Brightness', // "Screen Brightness" -> "Brightness"
	313: '1 (8% Night)', // "1" -> "1 (8% Night)"
	314: '2 (30% Low)', // "2" -> "2 (30% Low)"
	315: '3 (55% Med)', // "3" -> "3 (55% Med)"
	316: '4 (65% High)', // "4" -> "4 (65% High)"
	317: '5 (80% Max)', // "5" -> "5 (80% Max)"
	318: 'Power Off Settings', // "Shutdown Settings" -> "Power Off Settings"
	319: 'Sleep Timer', // "Power Off Timers" (定时关机) -> "Sleep Timer"
	326: 'Idle Power Off', // "Power-saving Shutdown" (省电关机) -> "Idle Power Off"
	333: 'Set Time', // "Clock Setting" -> "Set Time"
	336: '5 Seconds', // "15 Seconds" -> "5 Seconds" (paired with 0x556BA 15s -> 5s battery patch)
	338: '1 Minute', // "1 Minutes" (grammar error) -> "1 Minute"
	342: 'Always On', // "Screen Always On" -> "Always On"
	343: 'Theme', // "Interface Style" -> "Theme"
	345: 'Midnight Black', // "Midnight black" (casing) -> "Midnight Black"
	346: 'Sakura Pink', // "Sweet Pink" -> "Sakura Pink"
	365: 'Nederlands', // "Hollands" -> "Nederlands"
	367: 'Čeština', // "Číština" (Czech mistranslated as "Chinese" in Czech!) -> "Čeština"
	371: 'About Device', // "Information" (产品信息) -> "About Device"
	373: 'Factory Reset', // "Reset All Settings" -> "Factory Reset"
	374: 'Format Internal Storage', // "Format Disk" -> "Format Internal Storage"
	375: 'Format MicroSD Card', // "Format TF Card" -> "Format MicroSD Card"
	376: 'E-Book Settings', // "Text Settings   " (trailing spaces)
	377: 'Go to Page', // "Page selection" -> "Go to Page"
	378: 'Save Bookmark', // "Save BookMark"
	379: 'Load Bookmark', // "Load BookMark"
	380: 'Delete Bookmark', // "Delete BookMark"
	381: 'Page Background', // "Back paper selection" -> "Page Background"
	382: 'Eye Care Green', // "Eye protection" -> "Eye Care Green"
	383: 'Light Blue', // "Light blue" -> "Light Blue"
	384: 'Kraft Paper', // "Kraft paper" -> "Kraft Paper"
	385: 'Wine Red', // "Wine red" -> "Wine Red"
	386: 'Font Color', // "E-book color" (字体颜色) -> "Font Color"
	391: 'Manual Scroll', // "Manual browsing" -> "Manual Scroll"
	392: 'Auto-Scroll Interval', // "Auto Play Time" (自动浏览时间) -> "Auto-Scroll Interval"
	393: '2 Seconds', // "2 s"
	394: '4 Seconds', // "4 s"
	395: '6 Seconds', // "6 s"
	396: '8 Seconds', // "8 s"
	397: '10 Seconds', // "10 s"
	399: 'Open Dictionary', // "Start Dictionary" -> "Open Dictionary"
	400: 'Vocabulary List', // "List of new words" (生词本) -> "Vocabulary List"
	401: 'Word Autocomplete', // "Word Association Switch" -> "Word Autocomplete"
	402: 'Disabled', // "Close" (关闭) -> "Disabled"
	403: 'Enabled', // "Open" (打开) -> "Enabled"
	404: 'Clear Vocabulary', // "Clear list" -> "Clear Vocabulary"
	405: 'Translation Color', // "Translation color" -> "Translation Color"
	410: 'Scroll Speed', // "Screen scrolling time" -> "Scroll Speed"
	411: '5 Seconds', // "5 s"
	412: '10 Seconds', // "10s"
	413: '20 Seconds', // "20s"
	414: '30 Seconds', // "30s"
	419: 'Off (Flat)', // "Normal" (EQ Off) -> "Off (Flat)" (consistent with [16] & [247])
	420: 'Bass', // "BASS" -> "Bass"
	421: 'Metal', // "Heavy" (重金属) -> "Metal"
	425: 'Custom EQ', // "Custom" -> "Custom EQ"
	442: 'Nederlands', // "Hollands" -> "Nederlands"
	444: 'Čeština', // "Číština" -> "Čeština"
	448: 'Favorites', // "My Favorite" -> "Favorites"
	449: 'Favorites', // "My Favorite[1]" -> "Favorites"
	450: 'Favorites', // "My Favorite[0]" -> "Favorites"
	451: 'Favorites', // "My Favorite[0]" -> "Favorites"
	452: 'Favorites' // "My Favorite[0]" -> "Favorites"
};

/**
 * Curated Japanese localization fixes for Echo Mini V3.9.0 (Language index 3)
 * Fixes ~135 untranslated English strings, broken typos ("My Favorit", "Flash Memery", "Scaning", "空が青い", "さくらパウダー"),
 * and unnatural literal Chinese-to-Japanese translations. Every character is verified in the Partition 2 16px glyph table.
 */
export const JAPANESE_STRING_FIXES: Readonly<Record<number, string>> = {
	0: '音楽再生', // "音楽再生" (Music Playback)
	1: '再生設定', // "音楽設定" -> "再生設定" (consistent with [232])
	2: 'イコライザー', // "イコライザ" -> "イコライザー"
	3: 'ファイル一覧', // "ファイルブラウズ" -> "ファイル一覧"
	4: 'お気に入り', // "My Favorit" (typo & untranslated!) -> "お気に入り"
	5: '電子ブック', // "EBook" -> "電子ブック"
	7: 'システム設定', // "システム設定"
	9: 'FMラジオ', // "Radio" -> "FMラジオ"
	12: '辞書', // "Dictionary" -> "辞書"
	15: 'テーマ', // "スタイル" -> "テーマ"
	16: 'オフ', // "NOR" -> "オフ"
	18: 'ロック', // "ROCK" -> "ロック"
	19: 'ポップ', // "POP" -> "ポップ"
	20: 'クラシック', // "CLASS" -> "クラシック"
	21: 'バス', // "BASS" -> "バス"
	22: 'ジャズ', // "JAZZ" -> "ジャズ"
	23: 'カスタム', // "USER" -> "カスタム"
	24: '不明', // "Unknown" (未知) -> "不明"
	25: '歌詞ファイルなし', // "~No Lyric File~" -> "歌詞ファイルなし"
	26: '手動', // "Manual" -> "手動"
	27: 'プリセット', // "Preset" -> "プリセット"
	28: '局を保存', // "Mem" -> "局を保存"
	29: '局を削除', // "Del" -> "局を削除"
	30: '局を選択', // "Select Preset" -> "局を選択"
	31: '自動スキャン', // "Auto" -> "自動スキャン"
	38: '削除しますか？', // "削除しますか？"
	40: '局を保存しますか？', // "Replace OK?  " -> "局を保存しますか？"
	41: '局を削除しますか？', // "Delete OK?" -> "局を削除しますか？"
	49: '準備中...', // "準備中...      " -> "準備中..."
	51: 'ファイル作成エラー', // "Creat File Error!" -> "ファイル作成エラー"
	52: '空き容量がありません', // "メモリ残量無し" -> "空き容量がありません"
	53: '本体ストレージ', // "Flash Memery" (typo & untranslated!) -> "本体ストレージ"
	54: 'SDカード', // "SD Card " -> "SDカード"
	56: '警告', // "アラーム" (mistranslation of 警告) -> "警告"
	57: 'はい', // "Yes" -> "はい"
	58: 'いいえ', // "No" -> "いいえ"
	59: '戻る', // "Exit" -> "戻る"
	60: 'お待ちください...', // "Please Wait……" -> "お待ちください..."
	61: 'バッテリー残量低下！', // "ローバッテリー!" -> "バッテリー残量低下！"
	62: 'ファームウェア更新？', // "Firmware Upgrade?" -> "ファームウェア更新？"
	63: 'USB接続中...', // "Connect USB" -> "USB接続中..."
	64: '設定を初期化しますか？', // "初期設定に戻す?" -> "設定を初期化しますか？"
	65: '本体を初期化しますか？', // "FLASH初期化？" -> "本体を初期化しますか？"
	66: 'SDを初期化しますか？', // "SDカード初期化?" -> "SDを初期化しますか？"
	67: '初期化中...', // "初期化中..."
	68: '非対応の形式です', // "File Format Error! [9]" -> "非対応の形式です"
	69: 'exFATは非対応です', // "exFATは非対応です"
	70: '音楽ファイルがありません', // "ファイルがありません!" -> "音楽ファイルがありません"
	71: '録音ファイルがありません', // "録音ファイル無し" -> "録音ファイルがありません"
	72: 'ファイル削除', // "ファイル削除"
	73: 'ファイルを削除しますか？', // "ファイル削除?" -> "ファイルを削除しますか？"
	74: 'ファイルを削除中...', // "ファイル削除中..." -> "ファイルを削除中..."
	77: '読み込み中...', // "Loading..." -> "読み込み中..."
	78: '電子ブック', // "Text" -> "電子ブック"
	80: 'C: 本体', // "C:FLASH" -> "C: 本体"
	81: 'D: 本体', // "D:FLASH" -> "D: 本体"
	82: 'D: SDカード', // "D:SD CARD" -> "D: SDカード"
	83: 'E: SDカード', // "E:SD CARD" -> "E: SDカード"
	84: 'ファイルがありません', // "No File!" -> "ファイルがありません"
	85: 'SDカードがありません', // "No Card!" -> "SDカードがありません"
	86: '書き込みエラー', // "Write File Error!" -> "書き込みエラー"
	87: 'ファイル終了エラー', // "Close File Error!" -> "ファイル終了エラー"
	88: 'メディアライブラリ', // "メディアライブラリ"
	90: 'すべての曲', // "すべての音楽" -> "すべての曲"
	91: 'アーティスト', // "アーティスト"
	94: 'プレイリスト', // "プレイリスト"
	95: 'フォルダ', // "フォルダ一覧    " -> "フォルダ"
	96: '録音ファイル', // "録音ファイル"
	97: 'お気に入り', // "お気に入り"
	98: 'ライブラリ更新', // "ライブラリ更新"
	99: 'ファームウェア更新中...', // "ファームウェア更新…… " -> "ファームウェア更新中..."
	100: 'ファームウェア修復中...', // "ファームウェアリカバリー…… " -> "ファームウェア修復中..."
	101: 'レジューム再生', // "Breakpoint player" -> "レジューム再生"
	102: 'タイトル', // "タイトル" (Title)
	103: 'お気に入りに追加', // "お気に入りに追加"
	104: 'お気に入りに追加', // "お気に入りに追加[0]" -> "お気に入りに追加"
	105: 'お気に入りに追加', // "お気に入りに追加[0]" -> "お気に入りに追加"
	106: 'お気に入りに追加', // "お気に入りに追加[0]" -> "お気に入りに追加"
	107: 'お気に入りを消去', // "お気に入り削除" -> "お気に入りを消去"
	108: 'ライブラリ更新中...', // "ライブラリ更新…… " -> "ライブラリ更新中..."
	109: 'ライブラリを更新しますか？', // "ライブラリ更新する？" -> "ライブラリを更新しますか？"
	110: 'ライブラリ更新中...', // "Updating Library" -> "ライブラリ更新中..."
	111: 'ICエラー', // "IC Error" -> "ICエラー"
	112: 'ラジオ終了中...', // "Radioを閉じる" -> "ラジオ終了中..."
	113: '辞書を読み込み中...', // "Dictionary loading" -> "辞書を読み込み中..."
	114: '電源を切らないでください', // "Do not turn off！" -> "電源を切らないでください"
	120: 'スキャン中...', // "Scaning" (typo!) -> "スキャン中..."
	121: '接続を解除しますか？', // "Disconnect  Device？" -> "接続を解除しますか？"
	122: 'ペアリング解除しますか？', // "Delete Device？" -> "ペアリング解除しますか？"
	123: '検索中...', // "Scaning" (typo!) -> "検索中..."
	124: '接続中...', // "Connecting" -> "接続中..."
	125: 'Bluetooth接続中...', // "BT Connecting" -> "Bluetooth接続中..."
	126: '接続しました', // "Connecting Succeed" -> "接続しました"
	127: '切断しました', // "Disconnect" -> "切断しました"
	128: 'BluetoothをONにしてください', // "Please Open Bluetooth!" -> "BluetoothをONにしてください"
	129: 'BluetoothをOFFにしてください', // "Please Close Bluetooth!" -> "BluetoothをOFFにしてください"
	130: 'ペアリングされていません', // "Bluetooth is not paired" -> "ペアリングされていません"
	132: '日', // "SUN" -> "日"
	133: '月', // "MON" -> "月"
	134: '火', // "TUE" -> "火"
	135: '水', // "WED" -> "水"
	136: '木', // "THU" -> "木"
	137: '金', // "FRI" -> "金"
	138: '土', // "SAT" -> "土"
	218: 'お気に入りから削除', // "移動" -> "お気に入りから削除"
	220: '取り外す前にイジェクト', // "切断しないでください" -> "取り外す前にイジェクト"
	221: 'USBモード', // "USB connection options" -> "USBモード"
	222: 'USBストレージ', // "USB data copying" -> "USBストレージ"
	223: 'USB DACモード', // "USB audio decoding" -> "USB DACモード"
	224: '初期設定に戻しました', // "初期設定に戻す?" -> "初期設定に戻しました"
	225: 'X2', // "X2"
	226: '短押:音量 / 2回押:曲送り', // "Short press volume" -> "短押:音量 / 2回押:曲送り"
	227: '短押:曲送り / 2回押:音量', // "Double click volume" -> "短押:曲送り / 2回押:音量"
	228: 'USB DAC音量', // "UAC Volume" -> "USB DAC音量"
	229: 'Bluetooth音量', // "BT Volume" -> "Bluetooth音量"
	230: '本体音量', // "Player Volume" -> "本体音量"
	233: 'アルバムアート表示', // "カバー表示" -> "アルバムアート表示"
	234: 'オン', // "ON" -> "オン"
	235: 'オフ', // "OFF" -> "オフ"
	236: '最大音量制限', // "音量制限" -> "最大音量制限"
	237: '再生モード・スキップ', // "ループ設定" (parent submenu) -> "再生モード・スキップ"
	238: '再生順・リピート', // "リピート設定" (child option) -> "再生順・リピート"
	239: '全曲リピート', // "全曲リピート" (Repeat All)
	240: '1曲リピート', // "シングルリピート" (Loop Once) -> "1曲リピート"
	241: '順再生', // "連続再生" (Sequential Play) -> "順再生"
	242: 'シャッフル再生', // "ランダム再生" (Shuffle Play) -> "シャッフル再生"
	243: 'フォルダスキップ', // "フォルダのジャンプ" -> "フォルダスキップ"
	244: 'オフ', // "Off" -> "オフ"
	245: 'オン', // "ON" -> "オン"
	246: 'イコライザー', // "EQ選択" -> "イコライザー"
	247: 'オフ', // "Off" -> "オフ"
	248: 'レトロ', // "Retro" (复古) -> "レトロ"
	249: 'バス', // "Bass" (重低音) -> "バス"
	250: 'メタル', // "Heavy" (重金属) -> "メタル"
	251: 'ポップ', // "Pop" (流行) -> "ポップ"
	252: 'ジャズ', // "Jazz" (爵士) -> "ジャズ"
	253: 'ユニーク', // "Unique" (独特) -> "ユニーク"
	254: 'カスタムEQ', // "User EQ" (自定义) -> "カスタムEQ"
	255: 'DACフィルター', // "フィルター " -> "DACフィルター"
	260: 'NOS (非オーバーサンプリング)', // "Non Over Sample" -> "NOS (非オーバーサンプリング)"
	261: 'ゲイン設定', // "ゲイン調整" -> "ゲイン設定"
	262: 'ローゲイン', // "LOW" -> "ローゲイン"
	263: 'ハイゲイン', // "HIGH" -> "ハイゲイン"
	264: 'ボタン操作切替', // "ボタン切り替え" -> "ボタン操作切替"
	265: 'モードA (単押:音量)', // "モードA" -> "モードA (単押:音量)"
	266: 'モードB (単押:曲送)', // "モードB" -> "モードB (単押:曲送)"
	267: 'モードC (長押:曲送)', // "モードC" -> "モードC (長押:曲送)"
	268: '音量ボタン入替', // "ボリュームボタン交換" -> "音量ボタン入替"
	269: 'モードA (左+ / 右-)', // "モードA" -> "モードA (左+ / 右-)"
	270: 'モードB (左- / 右+)', // "モードB" -> "モードB (左- / 右+)"
	271: '歌詞表示', // "歌詞スイッチ" -> "歌詞表示"
	272: 'オン', // "ON" -> "オン"
	273: 'オフ', // "OFF" -> "オフ"
	274: 'LRバランス', // "チャネルバランス" -> "LRバランス"
	281: '録音開始', // "Recording" -> "録音開始"
	282: '録音ファイル', // "Record File" -> "録音ファイル"
	290: '低', // "Low" -> "低"
	291: '中', // "Medium" -> "中"
	292: '高', // "High" -> "高"
	294: '本体ストレージ', // "FLASH" -> "本体ストレージ"
	295: 'SDカード', // "SD CARD" -> "SDカード"
	298: 'Bluetooth', // "Bluetooth Switch" -> "Bluetooth"
	299: 'オン', // "Bluetooth On" -> "オン"
	300: 'オフ', // "Bluetooth Off" -> "オフ"
	302: 'ペア済み機器', // "設定済み" -> "ペア済み機器" (96px, fits 134px top bar & settings without overlap)
	303: '画面設定', // "画面設定"
	304: '画面消灯時間', // "タイムアウト" -> "画面消灯時間"
	305: '5秒', // "15秒" -> "5秒" (paired with 0x556AA 15s -> 5s battery patch)
	311: '常時オン', // "常にON" -> "常時オン"
	312: '画面の明るさ', // "輝度設定" -> "画面の明るさ"
	313: '1 (8% 夜間)', // "1" -> "1 (8% 夜間)"
	314: '2 (30% 低)', // "2" -> "2 (30% 低)"
	315: '3 (55% 中)', // "3" -> "3 (55% 中)"
	316: '4 (65% 高)', // "4" -> "4 (65% 高)"
	317: '5 (80% 最大)', // "5" -> "5 (80% 最大)"
	318: '電源オフ設定', // "オートパワーオフ" -> "電源オフ設定"
	319: 'スリープタイマー', // "時間設定" -> "スリープタイマー"
	320: 'オフ', // "OFF" -> "オフ"
	326: '無操作電源オフ', // "パワーセーブ" -> "無操作電源オフ"
	327: 'オフ', // "OFF" -> "オフ"
	330: '10分', // "10 分" -> "10分"
	333: '時刻設定', // "時間設定" -> "時刻設定"
	334: 'スクリーンセーバー時間', // "表示時間" -> "スクリーンセーバー時間"
	335: 'オフ', // "OFF" -> "オフ"
	336: '5秒', // "15秒" -> "5秒" (paired with 0x556BA 15s -> 5s battery patch)
	342: '常時オン', // "常にON" -> "常時オン"
	343: 'テーマ', // "画面モード" -> "テーマ"
	344: 'エレガントホワイト', // "ホワイト" -> "エレガントホワイト"
	345: 'ミッドナイトブラック', // "ダーク" -> "ミッドナイトブラック"
	346: 'サクラピンク', // "さくらパウダー" -> "サクラピンク"
	347: 'スカイブルー', // "空が青い" (literal "the sky is blue"!) -> "スカイブルー"
	348: 'レトロゴールド', // "復古金" -> "レトロゴールド"
	371: 'デバイス情報', // "Information" -> "デバイス情報"
	372: '対応オーディオ形式', // "音楽サポート" -> "対応オーディオ形式"
	373: '工場出荷状態に戻す', // "オールリセット" -> "工場出荷状態に戻す"
	374: '本体ストレージ初期化', // "ディスクフォーマット" -> "本体ストレージ初期化"
	375: 'SDカード初期化', // "SDカードフォーマット" -> "SDカード初期化"
	415: 'ツール', // "Tools" -> "ツール"
	416: 'ストップウォッチ', // "Stopwatch" -> "ストップウォッチ"
	417: 'カレンダー', // "Calendar" -> "カレンダー"
	418: 'イコライザー', // "EQ選択" -> "イコライザー"
	419: 'オフ', // "Normal" -> "オフ"
	420: 'バス', // "BASS" -> "バス"
	421: 'メタル', // "Heavy" -> "メタル"
	422: 'ポップ', // "Pop" -> "ポップ"
	423: 'ジャズ', // "Jazz" -> "ジャズ"
	424: 'ユニーク', // "Unique" -> "ユニーク"
	425: 'カスタムEQ', // "User EQ" -> "カスタムEQ"
	448: 'お気に入り', // "私のお気に入り" -> "お気に入り"
	449: 'お気に入り', // "私のお気に入り[1]" -> "お気に入り"
	450: 'お気に入り', // "私のお気に入り[0]" -> "お気に入り"
	451: 'お気に入り', // "私のお気に入り[0]" -> "お気に入り"
	452: 'お気に入り' // "私のお気に入り[0]" -> "お気に入り"
};

export class StringExtractor {
	private readonly firmware: Uint8Array;
	private readonly reader: BinaryReader;
	private readonly part4Offset: number;
	private readonly part4Size: number;

	constructor(firmwareData: Uint8Array) {
		this.firmware = firmwareData;
		this.reader = new BinaryReader(firmwareData);
		this.part4Offset = this.reader.readU32LE(0x0f8);
		this.part4Size = this.reader.readU32LE(0x0fc);
	}

	/**
	 * Number of languages in Partition 4
	 */
	getLanguageCount(): number {
		if (this.part4Offset === 0 || this.part4Offset + 2 > this.firmware.length) return 0;
		return this.reader.readU16LE(this.part4Offset);
	}

	/**
	 * Get the absolute byte offset of a language table (default 2 = English)
	 */
	getLanguageTableOffset(langIndex = 2): number {
		const count = this.getLanguageCount();
		if (langIndex < 0 || langIndex >= count) {
			throw new RangeError(`Language index ${langIndex} out of range (0..${count - 1})`);
		}
		const relOffset = this.reader.readU32LE(this.part4Offset + 2 + langIndex * 4);
		return this.part4Offset + relOffset;
	}

	/**
	 * Read all 453 UTF-16LE string entries for a given language
	 */
	listStrings(langIndex = 2): FirmwareStringEntry[] {
		const baseOffset = this.getLanguageTableOffset(langIndex);
		const entries: FirmwareStringEntry[] = [];

		for (let id = 0; id < RECORDS_PER_LANGUAGE; id++) {
			const offset = baseOffset + id * STRING_RECORD_STRIDE;
			const stringOffset = offset + STRING_HEADER_SIZE;
			if (stringOffset + STRING_BUFFER_SIZE > this.firmware.length) break;

			let text = '';
			for (let i = 0; i < STRING_BUFFER_SIZE / 2; i++) {
				const code = this.reader.readU16LE(stringOffset + i * 2);
				if (code === 0 || code === 0xffff) break;
				text += String.fromCharCode(code);
			}

			entries.push({ id, offset, stringOffset, text });
		}

		return entries;
	}

	/**
	 * Replace a string in-place inside its fixed 200-byte UTF-16LE buffer
	 * Safe by construction: never alters record length, headers, or adjacent offsets.
	 */
	replaceString(id: number, newText: string, langIndex = 2): boolean {
		if (id < 0 || id >= RECORDS_PER_LANGUAGE) return false;
		const maxChars = STRING_BUFFER_SIZE / 2 - 1; // 99 UTF-16LE code units + NUL terminator
		if (newText.length > maxChars) {
			throw new Error(`String too long (${newText.length} chars, max ${maxChars})`);
		}

		const baseOffset = this.getLanguageTableOffset(langIndex);
		const stringOffset = baseOffset + id * STRING_RECORD_STRIDE + STRING_HEADER_SIZE;
		if (stringOffset + STRING_BUFFER_SIZE > this.firmware.length) return false;

		// Zero-fill the entire 200-byte UTF-16LE string buffer first
		this.firmware.fill(0, stringOffset, stringOffset + STRING_BUFFER_SIZE);

		// Write new UTF-16LE code units
		for (let i = 0; i < newText.length; i++) {
			const code = newText.charCodeAt(i);
			this.firmware[stringOffset + i * 2] = code & 0xff;
			this.firmware[stringOffset + i * 2 + 1] = (code >> 8) & 0xff;
		}

		return true;
	}

	/**
	 * Detect official V4.0.0 (HIFIEC40.IMG, build date 2026-10-20, SMALL_BASE = 0x0018C640)
	 */
	isV400(): boolean {
		if (this.firmware.length < 0x200) return false;
		const view = new DataView(this.firmware.buffer, this.firmware.byteOffset, this.firmware.byteLength);
		return view.getUint32(0x78, true) === 0x0018c640;
	}

	/**
	 * Apply all curated English (lang 2) and Japanese (lang 3) string fixes + verified binary optimizations
	 */
	applyEnglishFixes(): Array<{ id: number; before: string; after: string }> {
		const is400 = this.isV400();
		const currentEn = this.listStrings(2);
		const changes: Array<{ id: number; before: string; after: string }> = [];

		for (const [idStr, rawText] of Object.entries(ENGLISH_STRING_FIXES)) {
			const id = Number(idStr);
			const newText = is400 && id === 94 ? 'M3U Playlists' : rawText;
			const existing = currentEn[id]?.text ?? '';
			if (existing !== newText) {
				this.replaceString(id, newText, 2);
				changes.push({ id, before: existing, after: newText });
			}
		}

		const currentJa = this.listStrings(3);
		for (const [idStr, rawText] of Object.entries(JAPANESE_STRING_FIXES)) {
			const id = Number(idStr);
			const newText = is400 && id === 94 ? 'M3Uプレイリスト' : rawText;
			const existing = currentJa[id]?.text ?? '';
			if (existing !== newText) {
				this.replaceString(id, newText, 3);
				changes.push({ id, before: existing, after: newText });
			}
		}

		this.applyBinaryPatches();
		return changes;
	}

	/**
	 * Apply an ECPATCH1 binary patch buffer (e.g., HIFIEC58.ecpatch for 16-bit Ogg Vorbis + Opus 1.5.2).
	 * On V4.0.0 (HIFIEC40.IMG), automatically relocates the bit-identical Mod 74 (Opus) & Mod 77 (16-bit Vorbis)
	 * payloads by +0x2E14 and applies V4.0.0-rebased hooks for Sniffer, OggTags, OggCover, OPUS badges, and WMA->OPU tables.
	 */
	applyEcPatch(patchBytes: Uint8Array): number {
		if (patchBytes.length < 80) return 0;
		const magic = String.fromCharCode(...patchBytes.subarray(0, 8));
		if (magic !== 'ECPATCH1') {
			throw new Error(`Invalid ECPATCH1 magic: ${magic}`);
		}
		const view = new DataView(patchBytes.buffer, patchBytes.byteOffset, patchBytes.byteLength);
		const nChunks = view.getUint32(76, true);
		const is400 = this.isV400();
		let pos = 80;
		let totalBytes = 0;

		if (!is400) {
			for (let i = 0; i < nChunks; i++) {
				const off = view.getUint32(pos, true);
				const len = view.getUint32(pos + 4, true);
				pos += 8;
				if (off + len <= this.firmware.length) {
					this.firmware.set(patchBytes.subarray(pos, pos + len), off);
					totalBytes += len;
				}
				pos += len;
			}
			return totalBytes;
		}

		// V4.0.0 relocation: copy Mod 74 (0x1039c0..0x120440) and Mod 77 (0x142284..0x15e9e0) shifted by +0x2E14
		const CODEC_DELTA = 0x2e14;
		for (let i = 0; i < nChunks; i++) {
			const off = view.getUint32(pos, true);
			const len = view.getUint32(pos + 4, true);
			const payload = patchBytes.subarray(pos + 8, pos + 8 + len);
			pos += 8 + len;
			const inMod74 = off >= 0x1039c0 && off + len <= 0x120440;
			const inMod77 = off >= 0x142284 && off + len <= 0x15e9e0;
			if ((inMod74 || inMod77) && off + CODEC_DELTA + len <= this.firmware.length) {
				this.firmware.set(payload, off + CODEC_DELTA);
				totalBytes += len;
			}
		}

		// V4.0.0 Opus Hook 1: Extension lists "WMA" -> "OPU" (Mod 0 data x4, Mod 39, Mod 31)
		const opu = [0x4f, 0x50, 0x55];
		for (const off of [0x55bbb, 0x55be9, 0x55c17, 0x55c42, 0x7b905, 0x98a91]) {
			if (
				(this.firmware[off] === 0x57 && this.firmware[off + 1] === 0x4d && this.firmware[off + 2] === 0x41) ||
				(this.firmware[off] === 0x4f && this.firmware[off + 1] === 0x50 && this.firmware[off + 2] === 0x55)
			) {
				this.firmware.set(opu, off);
				totalBytes += 3;
			}
		}

		// V4.0.0 Opus Hook 2: Mod 0 Content Sniffer OggS -> OpusHead @ 0x4398e (VMA 0x0306a1c2, 20 bytes)
		if (
			(this.firmware[0x4398e] === 0x01 && this.firmware[0x4398f] === 0xbf) ||
			(this.firmware[0x4398e] === 0x1d && this.firmware[0x4398f] === 0xd1)
		) {
			this.firmware.set(
				[
					0x1d, 0xd1, 0x4f, 0x20, 0x28, 0x70, 0x61, 0x7f, 0x47, 0x20,
					0x70, 0x29, 0x0e, 0xd1, 0x50, 0x20, 0x68, 0x70, 0x55, 0x20
				],
				0x4398e
			);
			totalBytes += 20;
		}

		// V4.0.0 Opus Hook 3: Mod 0 Tag Dispatcher TBB entry 4 -> Ogg case @ 0x47b1e (VMA 0x0306e352)
		if (this.firmware[0x47b1e] === 0x18 || this.firmware[0x47b1e] === 0x6c) {
			this.firmware[0x47b1e] = 0x6c;
			totalBytes += 1;
		}

		// V4.0.0 Opus Hook 4: Mod 0 OggTags OpusTags support @ 0x45b9c (VMA 0x0306c3d0, 102 bytes)
		// Relocated calls: adr r1 (0xa1d0), bl memcmp (0x03055d86), bl ParseVorbis (0x0306c0b2), bl FileSeek (0x0305a286)
		if (
			(this.firmware[0x45b9c] === 0x03 && this.firmware[0x45b9d] === 0x28) ||
			(this.firmware[0x45b9c] === 0x07 && this.firmware[0x45b9d] === 0x24)
		) {
			this.firmware.set(
				[
					0x07, 0x24, 0x4f, 0x28, 0x24, 0xd0, 0x03, 0x28, 0x19, 0xd1, 0x06, 0x22, 0xd0, 0xa1, 0x44, 0xa8,
					0xe9, 0xf7, 0xd1, 0xfc, 0x98, 0xb9, 0x00, 0x21, 0x9d, 0xf8, 0x04, 0x21, 0x08, 0x46, 0x2b, 0x5c,
					0xff, 0x2b, 0x01, 0xd0, 0x19, 0x44, 0x03, 0xe0, 0xff, 0x31, 0x01, 0x30, 0x90, 0x42, 0xf6, 0xdb,
					0x0b, 0x1b, 0x32, 0x46, 0x41, 0x46, 0x38, 0x46, 0xff, 0xf7, 0x53, 0xfe, 0x26, 0xe0, 0x3a, 0x46,
					0x01, 0x21, 0x06, 0x20, 0xc0, 0x43, 0xed, 0xf7, 0x36, 0xff, 0x9d, 0xf8, 0x04, 0x11, 0x0a, 0xe0,
					0x9d, 0xf8, 0x13, 0x01, 0x54, 0x28, 0xf2, 0xd1, 0x01, 0x20, 0x01, 0x21, 0x3a, 0x46, 0xed, 0xf7,
					0x2a, 0xff, 0x08, 0x24, 0xd7, 0xe7
				],
				0x45b9c
			);
			totalBytes += 102;
		}

		// V4.0.0 Opus Hook 5: Mod 18 Cover Dispatcher @ 0xa8e9b (VMA 0x03082be3) & OggCover @ 0xa93fa (VMA 0x03083142, 102 bytes)
		// Relocated calls: bl memcmp (0x03055d86), bl ParseOggCover (0x03082606), bl FileSeek (0x0305a286)
		if (this.firmware[0xa8e9b] === 0x4c || this.firmware[0xa8e9b] === 0xbc) {
			this.firmware[0xa8e9b] = 0xbc;
			totalBytes += 1;
		}
		if (
			(this.firmware[0xa93fa] === 0x03 && this.firmware[0xa93fb] === 0x28) ||
			(this.firmware[0xa93fa] === 0x4f && this.firmware[0xa93fb] === 0x28)
		) {
			this.firmware.set(
				[
					0x4f, 0x28, 0x23, 0xd0, 0x03, 0x28, 0x18, 0xd1, 0x06, 0x22, 0x49, 0xa1, 0x44, 0xa8, 0xd2, 0xf7,
					0x19, 0xfe, 0x90, 0xb9, 0x07, 0x20, 0x41, 0x42, 0x9d, 0xf8, 0x08, 0x21, 0x00, 0x20, 0x2b, 0x5c,
					0xc9, 0x18, 0x01, 0x30, 0xff, 0x2b, 0x01, 0xd1, 0x90, 0x42, 0xf8, 0xdb, 0x0a, 0x46, 0x23, 0x46,
					0x31, 0x46, 0x38, 0x46, 0xff, 0xf7, 0x46, 0xfa, 0xfd, 0xe6, 0x3a, 0x46, 0x01, 0x21, 0x06, 0x20,
					0xc0, 0x43, 0xd7, 0xf7, 0x7f, 0xf8, 0x9d, 0xf8, 0x08, 0x11, 0x0c, 0xe0, 0x9d, 0xf8, 0x13, 0x01,
					0x54, 0x28, 0xf2, 0xd1, 0x01, 0x20, 0x01, 0x21, 0x3a, 0x46, 0xd7, 0xf7, 0x73, 0xf8, 0x08, 0x20,
					0xd9, 0xe7, 0x00, 0xbf, 0x00, 0xbf
				],
				0xa93fa
			);
			totalBytes += 102;
		}

		// V4.0.0 Opus Hook 6: Mod 27 Format Badge "WMA" -> "OPUS" (2 sites: 0x889d0/0x88ab6 & 0x8972c/0x89812)
		const opusBadge = [0x4f, 0x23, 0x2b, 0x80, 0xa5, 0xf8, 0x02, 0x90, 0x55, 0x23, 0xab, 0x80, 0x53, 0x23, 0xeb, 0x80];
		for (const [beqOff, deadOff] of [
			[0x889d0, 0x88ab6],
			[0x8972c, 0x89812]
		]) {
			if (this.firmware[beqOff] === 0x74 || this.firmware[beqOff] === 0x71) {
				this.firmware[beqOff] = 0x71;
				this.firmware.set(opusBadge, deadOff);
				this.firmware.set([0x23, 0xab], deadOff + 17);
				totalBytes += 19;
			}
		}

		return totalBytes;
	}

	/**
	 * Apply verified binary optimizations (auto-dispatches V4.0.0 -> 4.0.1 vs V3.9.0 -> 3.9.1)
	 */
	applyBinaryPatches(): void {
		if (this.isV400()) {
			this.applyBinaryPatchesV400();
			return;
		}
		// 1a. Night-Mode Brightness Level 1 at 0x556A4: 85 (15% active PWM) -> 92 (8% active PWM), keeping Levels 2-5 [70, 45, 35, 20] unchanged
		if (
			this.firmware.length > 0x556aa &&
			(this.firmware[0x556a4] === 85 || this.firmware[0x556a4] === 92) &&
			this.firmware[0x556a5] === 70 &&
			this.firmware[0x556a6] === 45
		) {
			this.firmware[0x556a4] = 92; // 8% backlight power at Brightness 1
		}

		// 1b. 5-second Screen Timeout at 0x556AA and 0x556BA (verified against adjacent 30s = 0x001E)
		if (
			this.firmware.length > 0x556cc &&
			(this.firmware[0x556aa] === 0x0f || this.firmware[0x556aa] === 0x05) &&
			this.firmware[0x556ab] === 0x00 &&
			this.firmware[0x556ac] === 0x1e &&
			this.firmware[0x556ad] === 0x00
		) {
			this.firmware[0x556aa] = 0x05;
			this.firmware[0x556ba] = 0x05;
		}

		// 2. Ensure Theme 4 (Retro Gold -> Block 3 +930) & Theme 3 (Sky Blue -> Block 4 +1240) are not swapped at 0x03DFC2 & 0x03DFCC
		if (
			this.firmware.length > 0x03dfda &&
			(this.firmware[0x03dfc2] === 0x03 || this.firmware[0x03dfc2] === 0x04) &&
			this.firmware[0x03dfc3] === 0x2a &&
			(this.firmware[0x03dfcc] === 0x03 || this.firmware[0x03dfcc] === 0x04) &&
			this.firmware[0x03dfcd] === 0x2a
		) {
			this.firmware[0x03dfc2] = 0x04; // CMP R2, #4 (Retro Gold) -> +930 (Block 3 Gold bitmaps)
			this.firmware[0x03dfcc] = 0x03; // CMP R2, #3 (Sky Blue)   -> +1240 (Block 4 Blue bitmaps)
		}

		// 3a. Fast Boot Animation (Overlay 0 @ 0x02E1C2..0x02E1FA):
		//     Pre-backlight delay 200ms (0xC8) -> 20ms (0x14), frame delay 50ms (0x32) -> 5ms (0x05), step +1 (0x64 0x1C) -> +3 (0xE4 0x1C)
		if (
			this.firmware.length > 0x02e200 &&
			this.firmware[0x02e1c3] === 0x20 &&
			this.firmware[0x02e1f3] === 0x20 &&
			this.firmware[0x02e1f9] === 0x1c
		) {
			this.firmware[0x02e1c2] = 0x14; // movs r0, #20
			this.firmware[0x02e1f2] = 0x05; // movs r0, #5
			this.firmware[0x02e1f8] = 0xe4; // adds r4, r4, #3
		}

		// 3b. Fast Power-Off Animation (Overlay 0 @ 0x042D32 & 0x042D5A):
		//     Loop delay 50ms -> 15ms, final shutdown sleep 1000ms (4f f4 7a 70) -> 250ms (4f f0 fa 00)
		if (
			this.firmware.length > 0x042d60 &&
			this.firmware[0x042d33] === 0x20 &&
			this.firmware[0x042d5a] === 0x4f &&
			this.firmware[0x042d5d] === 0x70
		) {
			this.firmware[0x042d32] = 0x0f; // movs r0, #15
			this.firmware.set([0x4f, 0xf0, 0xfa, 0x00], 0x042d5a); // mov.w r0, #250
		}

		// 4. Fast Track Transition / AudioStart (80ms -> 15ms) & AudioStop/Pause/Resume/Skip (100ms -> 15ms) in Overlay 33
		for (const off of [0x0acb08, 0x0adece, 0x0ae5ba, 0x0ae5f4, 0x0ae68c]) {
			if (
				this.firmware.length > off + 2 &&
				(this.firmware[off] === 0x50 || this.firmware[off] === 0x64 || this.firmware[off] === 0x0f) &&
				this.firmware[off + 1] === 0x20
			) {
				this.firmware[off] = 0x0f; // movs r0, #15 (15ms soft-mute ramp delay)
			}
		}

		// 5. RockEQReduce9dB Attenuation Fix (Overlay 33 @ 0x0AF1FA):
		//    movs r4, #3 (3/8 = -8.52 dB) -> movs r4, #6 (6/8 = -2.50 dB)
		//    mov.w r12, #7 (7/16 = -7.18 dB) -> mov.w r12, #12 (12/16 = -2.50 dB)
		if (
			this.firmware.length > 0x0af200 &&
			this.firmware[0x0af1fb] === 0x24 &&
			this.firmware[0x0af1fc] === 0x4f &&
			this.firmware[0x0af1fd] === 0xf0 &&
			this.firmware[0x0af1ff] === 0x0c
		) {
			this.firmware[0x0af1fa] = 0x06; // movs r4, #6
			this.firmware[0x0af1fe] = 0x0c; // mov.w r12, #12
		}

		// 6a. Instant Single-Press Previous Track (Overlay 27 @ 0x089F84, RAM 0x0307E0B4):
		//     cmp r0, #7 (07 28); bge.n 0x307e0dc (12 da) -> nop (00 bf)
		if (
			this.firmware.length > 0x089f88 &&
			this.firmware[0x089f82] === 0x07 &&
			this.firmware[0x089f83] === 0x28 &&
			((this.firmware[0x089f84] === 0x12 && this.firmware[0x089f85] === 0xda) ||
				(this.firmware[0x089f84] === 0x00 && this.firmware[0x089f85] === 0xbf))
		) {
			this.firmware[0x089f84] = 0x00; // nop
			this.firmware[0x089f85] = 0xbf;
		}

		// 6b. 12-Second Fast-Forward / Rewind Scrubbing Step (Overlay 27):
		//     mov.w r1/r0, #8000 (4f f4 fa 51 / 50) -> mov.w r1/r0, #12032 (4f f4 3c 51 / 50)
		for (const off of [0x085d70, 0x0898ea, 0x089e4a, 0x089efa, 0x089fae, 0x089ff6, 0x08a1a6]) {
			if (
				this.firmware.length > off + 4 &&
				this.firmware[off] === 0x4f &&
				this.firmware[off + 1] === 0xf4 &&
				(this.firmware[off + 2] === 0xfa || this.firmware[off + 2] === 0x3c) &&
				(this.firmware[off + 3] === 0x51 || this.firmware[off + 3] === 0x50)
			) {
				this.firmware[off + 2] = 0x3c; // 12032 ms (~12s per seek step)
			}
		}

		// 7. Global Top Status Bar Live 3-Digit Battery Percentage HUD (000..100) + Linearized LiPo Curve:
		//    - Moves Output icon on non-playing screens (0x03DB9E) to x=200 (consistent with Now Playing)
		//    - Moves MicroSD icon (0x03DD64, 0x03DE60) from x=269 to x=218
		//    - Moves Repeat Mode icon in Now Playing (0x0882F0, 0x088CE8) from x=240 to x=234
		//    - Replaces duplicate 112B+116B volume digit blocks in StatusBar_Draw (0x03DDC2 & 0x03DE9A)
		//      with a shared Cortex-M3 hardware udiv/mls 3-digit renderer (Draw3Digits), an 8-tap IIR
		//      SARADC millivolt smoother (SmoothStoreMV @ 0x03064626, called from 0x03F81E), and a
		//      monotonic-hysteresis 3-digit Battery Percentage HUD (DrawBattPct @ 0x03064710) drawn
		//      at x=259, 267, 275 (y=4) right next to the Battery Icon at x=288.
		//    - Linearizes the 5-entry LiPo voltage lookup table at 0x0556CC ([3450, 3530, 3640, 3760, 3910] mV)
		//      and updates the post-charge 4-bar threshold at 0x03F794 to 3910 mV.
		if (this.firmware.length > 0x089000) {
			// 7a. Output icon x=245 -> x=200 (0x03DB9E)
			if (this.firmware[0x03db9f] === 0x21 && (this.firmware[0x03db9e] === 0xf5 || this.firmware[0x03db9e] === 0xc8)) {
				this.firmware[0x03db9e] = 0xc8;
			}
			// 7b. MicroSD icon x=269 -> x=218 (0x03DD64 & 0x03DE60)
			for (const off of [0x03dd64, 0x03de60]) {
				if (this.firmware[off] === 0x40 && this.firmware[off + 1] === 0xf2) {
					this.firmware[off + 2] = 0xda;
					this.firmware[off + 3] = 0x01;
				}
			}
			// 7c. Repeat Mode icon x=240 -> x=234 in Overlay 27 (0x0882F0 & 0x088CE8)
			for (const off of [0x0882f0, 0x088ce8]) {
				if (this.firmware[off + 1] === 0x21 && (this.firmware[off] === 0xf0 || this.firmware[off] === 0xea)) {
					this.firmware[off] = 0xea;
				}
			}
			// 7d. StatusBar_Draw Region 1 (0x03DDC2, 112 bytes): Volume call + Draw3Digits + SmoothStoreMV
			const statusBarReg1 = new Uint8Array([
				0xa0, 0x7c, 0x27, 0x26, 0x00, 0xf0, 0x01, 0xf8, 0x32, 0xe0, 0x10, 0xb5, 0x04, 0x46, 0x03, 0x25,
				0x0a, 0x22, 0xb4, 0xfb, 0xf2, 0xf3, 0x02, 0xfb, 0x13, 0x40, 0x1c, 0x46, 0x00, 0xf5, 0x90, 0x70,
				0x31, 0x46, 0x04, 0x22, 0x00, 0xf0, 0xa8, 0xfc, 0x08, 0x3e, 0x01, 0x3d, 0xf0, 0xd1, 0x10, 0xbd,
				0x80, 0x0a, 0x61, 0x68, 0x21, 0xb1, 0xca, 0x00, 0x52, 0x1a, 0x80, 0x18, 0x04, 0x30, 0xc0, 0x08,
				0x60, 0x60, 0x70, 0x47, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf,
				0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf,
				0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf
			]);
			this.firmware.set(statusBarReg1, 0x03ddc2);

			// 7e. StatusBar_Draw Region 2 (0x03DE9A, 166 bytes): Battery Icon + DrawBattPct + Volume Dirty Draw
			const statusBarReg2 = new Uint8Array([
				0xef, 0xf7, 0x25, 0xfb, 0x05, 0x46, 0x2c, 0x49, 0x08, 0x88, 0x00, 0x2d, 0x14, 0xbf, 0x00, 0xf5,
				0xa0, 0x70, 0x5f, 0x30, 0x80, 0xb2, 0x4f, 0xf4, 0x90, 0x71, 0x04, 0x22, 0x00, 0xf0, 0x40, 0xfc,
				0x01, 0x26, 0x01, 0xe0, 0x00, 0xbf, 0x00, 0x26, 0x00, 0xf0, 0x0b, 0xf8, 0x3e, 0x20, 0x04, 0xf0,
				0x28, 0xfa, 0x01, 0x28, 0x18, 0xbf, 0x70, 0xbd, 0xa0, 0x7c, 0x27, 0x26, 0xff, 0xf7, 0x79, 0xff,
				0x70, 0xbd, 0x00, 0xb5, 0xef, 0xf7, 0x03, 0xfb, 0x1c, 0x49, 0x4a, 0x68, 0x00, 0x28, 0x14, 0xbf,
				0x40, 0xf6, 0x9d, 0x53, 0x40, 0xf6, 0x7a, 0x53, 0xd2, 0x1a, 0xb8, 0xbf, 0x00, 0x22, 0x07, 0x23,
				0xb2, 0xfb, 0xf3, 0xf2, 0x64, 0x2a, 0xc8, 0xbf, 0x64, 0x22, 0x8b, 0x78, 0x83, 0xb1, 0x01, 0x3b,
				0x00, 0x28, 0x06, 0xd1, 0xd0, 0x1a, 0x00, 0x28, 0x06, 0xdd, 0x0a, 0x28, 0xb8, 0xbf, 0x1a, 0x46,
				0x02, 0xe0, 0x9a, 0x42, 0x38, 0xbf, 0x1a, 0x46, 0x9a, 0x42, 0x04, 0xbf, 0x00, 0x2e, 0x00, 0xbd,
				0x53, 0x1c, 0x8b, 0x70, 0x10, 0x46, 0x40, 0xf2, 0x13, 0x16, 0x5d, 0xf8, 0x04, 0xeb, 0xff, 0xf7,
				0x48, 0xbf, 0x00, 0xbf, 0x00, 0xbf
			]);
			this.firmware.set(statusBarReg2, 0x03de9a);

			// 7f. Call SmoothStoreMV from Battery_PollADC (0x03F81E)
			this.firmware.set([0xfe, 0xf7, 0xe8, 0xfa], 0x03f81e);

			// 7g. Linearized LiPo 4-Bar Threshold Table (0x0556CC) & Post-Charge 4-Bar Threshold (0x03F794)
			const view = new DataView(this.firmware.buffer, this.firmware.byteOffset, this.firmware.byteLength);
			const lipoThresholds = [3450, 3530, 3640, 3760, 3910];
			for (let i = 0; i < 5; i++) {
				view.setUint16(0x0556cc + i * 2, lipoThresholds[i], true);
			}
			// 0x03F794 (RAM 0x03065FC8): movw r0, #3830 (40 f6 f6 60) -> movw r0, #3910 (40 f6 46 70)
			if (this.firmware[0x03f794] === 0x40 && this.firmware[0x03f795] === 0xf6) {
				this.firmware[0x03f796] = 0x46;
				this.firmware[0x03f797] = 0x70;
			}
		}

		// 7h. BuildShuffleTable Bounds Clamp (Mod 33 @ 0x0ABDFA, RAM 0x0308665A) & Stock 0x0AE046 Restore:
		//     - Restore 0x0AE046 (RAM 0x030888A6) to stock beq.n 0x30888c4 (0d d0): File Browser always
		//       uses PlayType == 99 (0x63) which already takes beq.n 0x30888c4, whereas Media Library modes
		//       (PlayType != 99) must keep the 8,192 clamp so they do not read past the 8,192-entry sort table.
		//     - At 0x0ABDFA (RAM 0x0308665A in BuildShuffleTable): clamp r5 <= 8192 BEFORE reading [r4, r5, lsl #1].
		if (this.firmware.length > 0x0ae064) {
			if (
				this.firmware[0x0ae046] === 0x0d &&
				(this.firmware[0x0ae047] === 0xd0 || this.firmware[0x0ae047] === 0xe0)
			) {
				this.firmware[0x0ae047] = 0xd0; // stock beq.n 0x30888c4
			}
			if (
				(this.firmware[0x0abdfa] === 0xa9 && this.firmware[0x0abdfb] === 0x42) ||
				(this.firmware[0x0abdfa] === 0xb1 && this.firmware[0x0abdfb] === 0x42) ||
				(this.firmware[0x0abdfa] === 0xb5 && this.firmware[0x0abdfb] === 0xf5)
			) {
				this.firmware.set(
					[
						0xb5, 0xf5, 0x00, 0x5f, 0x88, 0xbf, 0x4f, 0xf4, 0x00, 0x55, // cmp.w r5, #8192; it hi; movhi.w r5, #8192
						0xa9, 0x42, 0x24, 0xbf, 0xb4, 0xf8, 0x02, 0x90, 0x34, 0xf8, 0x15, 0x80 // cmp r1, r5; itt cs; ldrhcs r9, [r4,#2]; ldrhcs r8, [r4, r5, lsl #1]
					],
					0x0abdfa
				);
			}
		}

		// 7i. FAT32/exFAT Hardware Watchdog Kick in ReadDirEntryFromSector (Mod 0 @ 0x031F9E, RAM 0x030587D2, 28 bytes):
		//     Stock FAT32 directory traversal loops (FAT_GetTotalSubDir, FAT_GetTotalFiles, StepNextDirInTree,
		//     GetGlobleFileNum, FindDirByGlobalFileNum) never call Watchdog_Clear (0x03061DA8), causing hardware
		//     watchdog resets when walking large FAT32 folder trees. Compact the 28-byte 4x ldrb/cmp 0xFFFFFFFF check
		//     into an 8-byte 32-bit ldr/adds/it/strbeq check and call bl 0x03061da8 (Watchdog_Clear) on every entry read.
		if (
			this.firmware.length > 0x031fba &&
			((this.firmware[0x031f9e] === 0x0c && this.firmware[0x031f9f] === 0xd0) ||
				(this.firmware[0x031f9e] === 0x0a && this.firmware[0x031f9f] === 0xd0))
		) {
			this.firmware.set(
				[
					0x0a, 0xd0, // beq.n 0x30587ea (LFN entry -> jump straight to Watchdog_Clear)
					0x20, 0x68, // ldr r0, [r4, #0]
					0x40, 0x1c, // adds r0, r0, #1 (0xFFFFFFFF -> 0x00000000, sets Z=1)
					0x08, 0xbf, // it eq
					0x20, 0x70, // strbeq r0, [r4, #0]
					0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, // 7x nop
					0x09, 0xf0, 0xdd, 0xfa // bl 0x03061da8 (Watchdog_Clear)
				],
				0x031f9e
			);
		}

		// 7j. File Browser (Mod 31) O(1) Track Selection Pipeline:
		//     - At 0x095994 (RAM 0x0307B914, 6 bytes): use O(1) index formula (page_top + cursor_row - TotalSubDirs + 1)
		//       whenever clicking a normal audio file (r5 == 1), bypassing the O(N_folder) 0x0307B72A scan.
		//     - At 0x095BCE..0x095BF9 (RAM 0x0307BB4E..0x0307BB79, 44 bytes): replace the dead [gSysConfig + 864] .CUE
		//       block with:
		//       (1) Single-Folder (RepeatScope < 4) O(1) bypass of GetGlobleFileNum (0x0305BCB4), setting r0 = r6 directly;
		//       (2) Direct copy of ClickedDirCluster ([r4, #8] -> [gPlayTrackState + 52]), 42-byte ClickedDirInfo
		//           (r4 + 36 -> gPlayTrackState + 80), and one-shot LocalTrackIndex (r6 -> [gPlayTrackState + 60]).
		//     - At 0x095C50..0x095C65 (RAM 0x0307BBD0..0x0307BBE5, 22 bytes): replace the second GetGlobleFileNum call
		//       (when checking if the clicked song is already playing in Single-Folder mode) with an O(1) comparison
		//       of ClickedDirCluster ([r4, #8]) == PlayingDirCluster ([r8, #52]).
		//     - At 0x095CD0 (RAM 0x0307BC50, 4 bytes): replace duplicate strb.w r9, [r5, #108] with branch to 0x0307BB5A
		//       after Audio_Stop() (0x0307BC4C) so gPlayTrackState receives the new folder descriptor in O(1) time.
		if (this.firmware.length > 0x095cd4) {
			if (
				(this.firmware[0x095994] === 0x03 && this.firmware[0x095995] === 0x28) ||
				(this.firmware[0x095994] === 0x01 && this.firmware[0x095995] === 0x2d)
			) {
				this.firmware.set(
					[
						0x01, 0x2d, // cmp r5, #1 (normal audio file?)
						0x40, 0xf0, 0xf0, 0x80 // bne.w 0x307bafa (only branch to slow path for .CUE r5 == 4)
					],
					0x095994
				);
			}
			if (this.firmware[0x095bce] === 0x95 && this.firmware[0x095bcf] === 0xf8) {
				this.firmware.set(
					[
						0x95, 0xf8, 0x6d, 0x00, // 0x0307bb4e: ldrb.w r0, [r5, #109] (RepeatScope setting)
						0x04, 0x28,             // 0x0307bb52: cmp r0, #4
						0x11, 0xd2,             // 0x0307bb54: bcs.n 0x307bb7a (Folder Skip = On -> GetGlobleFileNum)
						0x30, 0x46,             // 0x0307bb56: mov r0, r6 (Folder Skip = Off -> r0 = LocalTrackIndex)
						0x17, 0xe0,             // 0x0307bb58: b.n 0x307bb8a (store [sp, #48] in O(1) time)
						0xa0, 0x68,             // 0x0307bb5a: ldr r0, [r4, #8] (ClickedDirCluster)
						0xc8, 0xf8, 0x34, 0x00, // 0x0307bb5c: str.w r0, [r8, #52] (gPlayTrackState.DirCluster)
						0xe0, 0x68,             // 0x0307bb60: ldr r0, [r4, #12] (ClickedEntryIdx = CurDirEntryOffset - 1)
						0xc8, 0xf8, 0x38, 0x00, // 0x0307bb62: str.w r0, [r8, #56] (gPlayTrackState.CurDirEntryOffset)
						0x2a, 0x22,             // 0x0307bb66: movs r2, #42
						0x04, 0xf1, 0x24, 0x01, // 0x0307bb68: add.w r1, r4, #36 (ClickedDirInfo)
						0x08, 0xf1, 0x50, 0x00, // 0x0307bb6c: add.w r0, r8, #80 (gPlayTrackState.DirInfo)
						0xd9, 0xf7, 0xaf, 0xfe, // 0x0307bb70: bl 0x030558d2 (memcpy 42 bytes)
						0xa8, 0xf8, 0x3e, 0x60, // 0x0307bb74: strh.w r6, [r8, #62] (one-shot LocalTrackIndex for FindTrackInit)
						0x6c, 0xe0              // 0x0307bb78: b.n 0x307bc54
					],
					0x095bce
				);
			}
			if (
				(this.firmware[0x095c50] === 0x03 && this.firmware[0x095c51] === 0x23) ||
				(this.firmware[0x095c50] === 0xa2 && this.firmware[0x095c51] === 0x68)
			) {
				this.firmware.set(
					[
						0xa2, 0x68,             // 0x0307bbd0: ldr r2, [r4, #8] (ClickedDirCluster)
						0xd8, 0xf8, 0x34, 0x10, // 0x0307bbd2: ldr.w r1, [r8, #52] (PlayingDirCluster)
						0x91, 0x42,             // 0x0307bbd6: cmp r1, r2
						0x32, 0xd1,             // 0x0307bbd8: bne.n 0x307bc40 (different folder -> start new track)
						0x01, 0x21,             // 0x0307bbda: movs r1, #1
						0xc8, 0xf8, 0x3c, 0x10, // 0x0307bbdc: str.w r1, [r8, #60] (mark FileBrowserState synced != 0 for O(1) Back)
						0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf // 3x nop -> fall through to 0x0307bbe6
					],
					0x095c50
				);
			}
			if (
				(this.firmware[0x095cc0] === 0x85 && this.firmware[0x095cc1] === 0xf8) ||
				(this.firmware[0x095cc0] === 0xa8 && this.firmware[0x095cc1] === 0xf8)
			) {
				this.firmware.set(
					[
						0xa8, 0xf8, 0x0a, 0x90, // 0x0307bc40: strh.w r9, [r8, #10] (RepeatScope=0 so Mod 34 OnDeInit skips GetGlobleFileNum!)
						0x24, 0x49,             // 0x0307bc44: ldr r1, [pc, #144] ([0x307bcd8] = 0x03034464)
						0x25, 0x48,             // 0x0307bc46: ldr r0, [pc, #148] ([0x307bcdc] = 0x0301dcb8)
						0xdb, 0xf7, 0xf8, 0xfe, // 0x0307bc48: bl 0x3057a3c (StopService(Mod 33) in O(1)!)
						0x85, 0xf8, 0x6c, 0x90, // 0x0307bc4c: strb.w r9, [r5, #108] (clear resume flag AFTER StopService!)
						0x83, 0xe7,             // 0x0307bc50: b.n 0x307bb5a (jump to DirCluster/DirInfo cache helper)
						0x00, 0xbf              // 0x0307bc52: nop
					],
					0x095cc0
				);
			}
		}

		// 7k. FindTrackInit (Mod 0 @ 0x037212..0x037267, RAM 0x0305DA46..0x0305DA9B, 86 bytes):
		//     - Skip full-card CountAllFilesAcrossAllDirs (0x0305A744) when RepeatScope == 2 (Single-Folder mode).
		//     - Skip full-card FindDirByGlobalFileNum (0x0305A798) whenever Mod 31 has already populated
		//       [gPlayTrackState + 52] (DirCluster), [gPlayTrackState + 80] (DirInfo), and [gPlayTrackState + 62] (LocalTrackIndex),
		//       moving LocalTrackIndex into [gPlayTrackState + 60] (sync flag != 0) and clearing [gPlayTrackState + 62] = 0.
		if (
			this.firmware.length > 0x037268 &&
			((this.firmware[0x037212] === 0x1e && this.firmware[0x037213] === 0x46) ||
				(this.firmware[0x037212] === 0x62 && this.firmware[0x037213] === 0x81))
		) {
			this.firmware.set(
				[
					0x62, 0x81,             // 0x0305da46: strh r2, [r4, #10] (RepeatScope)
					0xa3, 0x81,             // 0x0305da48: strh r3, [r4, #12] (RepeatMode)
					0x0d, 0x46,             // 0x0305da4a: mov r5, r1 (SelectedTrackNum)
					0x03, 0x27,             // 0x0305da4c: movs r7, #3
					0x08, 0x38,             // 0x0305da4e: subs r0, #8
					0x02, 0x28,             // 0x0305da50: cmp r0, #2
					0x98, 0xbf,             // 0x0305da52: it ls
					0x3f, 0x1a,             // 0x0305da54: subls r7, r7, r0
					0x28, 0x46,             // 0x0305da56: mov r0, r5
					0x02, 0x2a,             // 0x0305da58: cmp r2, #2 (RepeatScope == 2?)
					0x03, 0xd0,             // 0x0305da5a: beq.n 0x305da64 (skip CountAllFilesAcrossAllDirs)
					0x39, 0x46,             // 0x0305da5c: mov r1, r7
					0x40, 0x46,             // 0x0305da5e: mov r0, r8
					0xfc, 0xf7, 0x70, 0xfe, // 0x0305da60: bl 0x305a744 (CountAllFilesAcrossAllDirs)
					0x20, 0x80,             // 0x0305da64: strh r0, [r4, #0]
					0x00, 0x28,             // 0x0305da66: cmp r0, #0
					0x04, 0xbf,             // 0x0305da68: itt eq
					0x01, 0x38,             // 0x0305da6a: subeq r0, #1 (r0 = -1)
					0xbd, 0xe8, 0xf0, 0x87, // 0x0305da6c: popeq.w {r4..r10, pc}
					0x20, 0x81,             // 0x0305da70: strh r0, [r4, #8]
					0xc4, 0xf8, 0x10, 0x80, // 0x0305da72: str.w r8, [r4, #16]
					0x4f, 0xf0, 0x01, 0x09, // 0x0305da76: mov.w r9, #1
					0x85, 0x42,             // 0x0305da7a: cmp r5, r0
					0x88, 0xbf,             // 0x0305da7c: it hi
					0x4d, 0x46,             // 0x0305da7e: movhi r5, r9
					0x65, 0x80,             // 0x0305da80: strh r5, [r4, #2]
					0x28, 0x46,             // 0x0305da82: mov r0, r5
					0xe5, 0x8f,             // 0x0305da84: ldrh r5, [r4, #62] (one-shot LocalTrackIndex from Mod 31)
					0xe5, 0x63,             // 0x0305da86: str r5, [r4, #60] (set [+60] = LocalTrackIndex sync flag, clear [+62] = 0)
					0x2e, 0x00,             // 0x0305da88: movs r6, r5 (set r6 = r5 and test Z)
					0x00, 0xbf,             // 0x0305da8a: nop
					0x11, 0xd1,             // 0x0305da8c: bne.n 0x305dab2 (direct O(1) seek via ClickedEntryIdx!)
					0x3b, 0x46,             // 0x0305da8e: mov r3, r7
					0x42, 0x46,             // 0x0305da90: mov r2, r8
					0x04, 0xf1, 0x34, 0x01, // 0x0305da92: add.w r1, r4, #52
					0xfc, 0xf7, 0x7f, 0xfe, // 0x0305da96: bl 0x305a798 (FindDirByGlobalFileNum)
					0x06, 0x46              // 0x0305da9a: mov r6, r0
				],
				0x037212
			);
		}

		// 7l. Music Playback Init (Mod 33 @ 0x0ADF22..0x0ADF33, RAM 0x03088782..0x03088793, 18 bytes):
		//     Skip redundant 0x03088528(3) full-card CountAllFilesAcrossAllDirs walk when entering Mod 33
		//     from File Browser (CheckFlag(345) == 0), since FindTrackInit is called immediately at 0x0308889C.
		//     Preserves the 0x03088528(3) empty-drive fallback when launched from Home Screen (CheckFlag(345) != 0).
		if (
			this.firmware.length > 0x0adf34 &&
			((this.firmware[0x0adf22] === 0x00 && this.firmware[0x0adf23] === 0x28) ||
				(this.firmware[0x0adf22] === 0xb6 && this.firmware[0x0adf23] === 0xf8))
		) {
			this.firmware.set(
				[
					0xb6, 0xf8, 0x66, 0x10, // 0x03088782: ldrh.w r1, [r6, #102]
					0x49, 0x1e,             // 0x03088786: subs r1, r1, #1
					0xa9, 0x61,             // 0x03088788: str r1, [r5, #24]
					0xc8, 0xb1,             // 0x0308878a: cbz r0, 0x30887c0 (CheckFlag(345) == 0 -> skip 0x03088528)
					0x63, 0x20,             // 0x0308878c: movs r0, #99
					0xa7, 0xf8, 0xf2, 0x00, // 0x0308878e: strh.w r0, [r7, #242]
					0x09, 0xe0              // 0x03088792: b.n 0x30887a8 (call 0x03088528(3) for Home Screen entry)
				],
				0x0adf22
			);
		}

		// 7m. File Browser Init (Mod 31 @ 0x09449A, RAM 0x0307A41A, 2 bytes):
		//     Skip the duplicate 0x0307A102 (2x folder count scans) + 0x03079F46 (folder page load scan)
		//     that immediately follow 0x0307A148 (which already executed both calls at 0x0307A22E and 0x0307A2A2).
		if (
			this.firmware.length > 0x09449c &&
			((this.firmware[0x09449a] === 0x32 && this.firmware[0x09449b] === 0x7a) ||
				(this.firmware[0x09449a] === 0x20 && this.firmware[0x09449b] === 0xe0))
		) {
			this.firmware.set([0x20, 0xe0], 0x09449a); // b.n 0x307a45e
		}

		// 7n. O(1) Back Navigation from Now Playing (Mod 27) to File Browser (Mod 31):
		//     - In Mod 27 (0x089A2A..0x089A39, RAM 0x0307DB5A..0x0307DB69, and 0x089C8E..0x089C9D, RAM 0x0307DDBE..0x0307DDCD):
		//       When PlayMode < 4 (Single-Folder mode) and [gPlayTrackState + 60] != 0 (FileBrowserState is in sync),
		//       skip GetGlobleFileNum (0x0305BCB4), clear [gPlayTrackState + 60] = 0 (r4 == 0), and tag LocalTrackIndex with bit 15 (0x8000).
		//     - In Mod 31 InitBrowserState (0x0943AA, RAM 0x0307A32A, 4 bytes):
		//       Only write RootCluster to node[depth] when depth == 0 (cbnz r1, 0x307a354; nop), preserving subfolder
		//       node[depth].DirCluster and node[depth].DirInfo when depth > 0!
		//     - In Mod 31 (0x0941E8..0x0941EB, RAM 0x0307A168..0x0307A16B, and cave at 0x09449C..0x0944B9, RAM 0x0307A41C..0x0307A439):
		//       If bit 15 of r4 (TrackNum) is set, extract r8 = r4 & ~0x8000 (LocalTrackIndex), clear Flag 349,
		//       and jump directly to 0x0307A236 using cached FileBrowserState.node[depth], skipping FindDirByGlobalFileNum
		//       and 0x0307A102 completely!
		if (this.firmware.length > 0x0944ba) {
			const mod27FastBack = [
				0x04, 0x29,             // cmp r1, #4 (PlayMode < 4?)
				0x0a, 0xd2,             // bcs.n +20 (All-Folders mode -> skip GetGlobleFileNum)
				0xa9, 0x8f,             // ldrh r1, [r5, #60] ([gPlayTrackState + 60] != 0?)
				0x19, 0xb1,             // cbz r1, +6 (0 = not synced -> run stock GetGlobleFileNum)
				0xac, 0x87,             // strh r4, [r5, #60] (clear [gPlayTrackState + 60] = 0 since r4 == 0)
				0x40, 0xf4, 0x00, 0x40, // orr.w r0, r0, #0x8000 (tag LocalTrackIndex with bit 15)
				0x02, 0xe0              // b.n +4 (jump to strh.w r0, [sp, #1])
			];
			if (
				(this.firmware[0x089a2a] === 0x02 && this.firmware[0x089a2b] === 0x29) ||
				(this.firmware[0x089a2a] === 0x04 && this.firmware[0x089a2b] === 0x29)
			) {
				this.firmware.set(mod27FastBack, 0x089a2a);
			}
			if (
				(this.firmware[0x089c8e] === 0x02 && this.firmware[0x089c8f] === 0x29) ||
				(this.firmware[0x089c8e] === 0x04 && this.firmware[0x089c8f] === 0x29)
			) {
				this.firmware.set(mod27FastBack, 0x089c8e);
			}
			if (
				(this.firmware[0x0943aa] === 0xc1 && this.firmware[0x0943ab] === 0xeb) ||
				(this.firmware[0x0943aa] === 0x99 && this.firmware[0x0943ab] === 0xb9)
			) {
				this.firmware.set([0x99, 0xb9, 0x00, 0xbf], 0x0943aa); // 0x0307a32a: cbnz r1, 0x307a354; nop
			}
			if (
				(this.firmware[0x0941e8] === 0x9b && this.firmware[0x0941e9] === 0xf8) ||
				(this.firmware[0x0941e8] === 0x00 && this.firmware[0x0941e9] === 0xf0)
			) {
				this.firmware.set([0x00, 0xf0, 0x58, 0xb9], 0x0941e8); // 0x0307a168: b.w 0x307a41c
				this.firmware.set(
					[
						0xe0, 0x0b,             // 0x0307a41c: lsrs r0, r4, #15 (bit 15 set?)
						0x06, 0xd1,             // 0x0307a41e: bne.n 0x307a42e (fast path!)
						0x09, 0x48,             // 0x0307a420: ldr r0, [pc, #36] ([0x307a448] = 0x0301d93c)
						0x00, 0x23,             // 0x0307a422: movs r3, #0
						0x03, 0x80,             // 0x0307a424: strh r3, [r0, #0] (clear [gPlayTrackState + 60] = 0 on Home entry)
						0x9b, 0xf8, 0x08, 0x30, // 0x0307a426: ldrb.w r3, [r11, #8] (displaced instruction)
						0xff, 0xf7, 0x9f, 0xbe, // 0x0307a42a: b.w 0x307a16c
						0x24, 0xf4, 0x00, 0x48, // 0x0307a42e: bic.w r8, r4, #0x8000 (r8 = LocalTrackIndex)
						0xab, 0xf8, 0x06, 0x80, // 0x0307a432: strh.w r8, [r11, #6]
						0x40, 0xf2, 0x5d, 0x10, // 0x0307a436: movw r0, #349
						0xee, 0xf7, 0x7a, 0xfb, // 0x0307a43a: bl 0x3068b32 (ClearFlag(349))
						0xa1, 0x4f,             // 0x0307a43e: ldr r7, [pc, #644] ([0x307a6c4] = 0x0301c5f8)
						0xb7, 0xf8, 0xcc, 0x01, // 0x0307a440: ldrh.w r0, [r7, #460] (r0 = FileBrowserState.depth)
						0xff, 0xf7, 0xf7, 0xbe, // 0x0307a444: b.w 0x307a236 (compute page_top/cursor_row in O(1)!)
						0x3c, 0xd9, 0x01, 0x03  // 0x0307a448: .word 0x0301d93c (&gPlayTrackState + 60)
					],
					0x09449c
				);
			}
		}

		// 7o. Firmware Version String Update ("3.9.0" -> "3.9.1" in Mod 32 About Screen):
		//     - English UTF-16LE "Software:3.9.0" @ 0x096DAA (RAM 0x0307A516): '0' (0x30) -> '1' (0x31)
		//     - Chinese UTF-16LE "软件版本:3.9.0" @ 0x096DC2 (RAM 0x0307A52E): '0' (0x30) -> '1' (0x31)
		if (
			this.firmware.length > 0x096dc4 &&
			this.firmware[0x096da6] === 0x39 &&
			this.firmware[0x096dbe] === 0x39
		) {
			this.firmware[0x096daa] = 0x31; // '1'
			this.firmware[0x096dc2] = 0x31; // '1'
		}

		// 7p. Mod 27 .LRC Lyric Search Redundant CountFilesInDir Bypass (0x0864EC & 0x086500, RAM 0x0307A61C & 0x0307A630):
		//     Skip the full-folder CountFilesInDir_FAT32 / CountFilesInDir_exFAT pre-pass before FindFirstEntryInDir
		//     by setting [r6, #0] = 0xFFFF directly; FindFirstEntryInDir (0x0307A66A) and FindNextEntryInDir (0x0307A6F2)
		//     already stop immediately when no .LRC file exists or when the end of the directory is reached.
		if (
			this.firmware.length > 0x086508 &&
			((this.firmware[0x0864ec] === 0x39 && this.firmware[0x0864ed] === 0x78) ||
				(this.firmware[0x0864ec] === 0x08 && this.firmware[0x0864ed] === 0xe0))
		) {
			this.firmware.set([0x08, 0xe0], 0x0864ec); // 0x0307a61c: b.n 0x307a630
			this.firmware.set([0x6f, 0xf0, 0x00, 0x00, 0xf9, 0xe7], 0x086500); // 0x0307a630: mvn.w r0, #0; b.n 0x307a62a
		}

		// 7q. Mod 9 USB DAC / DATA Detection Prompt Improvements (0x07F03A..0x07F041 & 0x07F0FC, RAM 0x0307CC5A & 0x0307CD1C):
		//     - Extend prompt timeout from 300 ticks (3.0s) to 1000 ticks (10.0s): cmp.w r0, #300 -> cmp.w r0, #1000
		//     - Default timeout fallback to DATA (r7 = 0) instead of last-used mode (r5) so unattended USB plug-in
		//       never silently enters power-hungry USB DAC mode: mov r7, r5 (0x462F) -> movs r7, #0 (0x2700)
		//     - Skip 5-frame toggle animation loop (draw final frame only): movs r6, #0 (0x2600) -> movs r6, #4 (0x2604)
		if (
			this.firmware.length > 0x07f100 &&
			this.firmware[0x07f03a] === 0xb0 &&
			this.firmware[0x07f03b] === 0xf5 &&
			(this.firmware[0x07f03c] === 0x96 || this.firmware[0x07f03c] === 0x7a) &&
			this.firmware[0x07f03d] === 0x7f
		) {
			this.firmware.set([0xb0, 0xf5, 0x7a, 0x7f], 0x07f03a); // 0x0307cc5a: cmp.w r0, #1000
			this.firmware.set([0x00, 0x27], 0x07f040); // 0x0307cc60: movs r7, #0 (under it hi)
		}
		if (
			this.firmware.length > 0x07f100 &&
			(this.firmware[0x07f0fc] === 0x00 || this.firmware[0x07f0fc] === 0x04) &&
			this.firmware[0x07f0fd] === 0x26
		) {
			this.firmware.set([0x04, 0x26], 0x07f0fc); // 0x0307cd1c: movs r6, #4
		}

		// 8. Restrict Languages to Only English (lang=2) and Japanese (lang=3)
		this.restrictToEnglishAndJapanese();
	}

	/**
	 * Apply verified V4.0.0 -> 4.0.1 binary patches (HIFIEC40.IMG base with native M3U + ALAC overhaul):
	 * - 1a/1b: Night-Mode Brightness Level 1 (8%) & 5s Screen/Screensaver Timeout (0x55C8C, 0x55C92, 0x55CA2)
	 * - 2:     Theme D/E dispatch check (0x3E4AE, 0x3E4B8)
	 * - 3a/3b: Fast Boot (0x2E516, 0x2E546, 0x2E54C) & Fast Power-Off (0x4321E, 0x43246)
	 * - 4:     Fast Track Transitions / AudioStart/Stop/Pause/Resume/Skip (80/100ms -> 15ms in Mod 33)
	 * - 5a/5b: RockEQReduce9dB (-2.5dB headroom @ 0xB200A) + 24-bit/32-bit PCM EQ Unlock (Mod 0 @ 0x40392, Mod 33 @ 0xAF79C; DSD untouched)
	 * - 6a/6b: Instant Single-Press Prev Track (Mod 27 @ 0x8BACE) & 12s Scrubbing (7 sites in Mod 27)
	 * - 7a-7g: Global StatusBar 3-Digit Battery % HUD with 11-Point Piecewise-Linear LiPo OCV Curve (-90mV charging IR comp),
	 *          SmoothStoreMV (0x3FD0A -> 0x03064B12), Linearized Batt_LevelTable (0x55CB4), Post-Charge 3910mV (0x3FC80)
	 * - 7h/7i: BuildShuffleTable 8192 Bounds Clamp (Mod 33 @ 0xAEBFE) & ReadDirEntry Watchdog Kick (Mod 0 @ 0x32392)
	 * - 7o:    About Screen Version "4.0.0" -> "4.0.1" (Mod 32 @ 0x99BA6, 0x99BBE)
	 * - 7q:    Mod 9 USB DAC/DATA Prompt: 10s timeout (0x7F62A), DATA fallback (0x7F630), Back = True Charge-Only Cancel (0x7F696 -> 0x7F6F8), instant toggle (0x7F6EC)
	 * - 7r:    Audit 1 Battery Breakthrough: FREQ_TABLE (0x05110C) fix leaked Bit 3 & Bit 4 + clean integer PLL divisors (240-480MHz instead of 1.34-1.44GHz PLL / 232MHz CoreA overclock) + Screen-ON __WFI (Mod 0 @ 0x418C6)
	 * - 7s:    Audit 3 USB Wall-Charger PHY Leak Fix: USB_DetectPoll (Mod 0 @ 0x42028 & 0x4203C -> bl USB_DetectStop 0x030687EE)
	 * - 8:     English + Japanese 2-Language Restriction
	 */
	applyBinaryPatchesV400(): void {
		const view = new DataView(this.firmware.buffer, this.firmware.byteOffset, this.firmware.byteLength);

		// 1a. Night-Mode Brightness Level 1 @ 0x55C8C: 85 (15%) -> 92 (8%)
		if (
			(this.firmware[0x55c8c] === 85 || this.firmware[0x55c8c] === 92) &&
			this.firmware[0x55c8d] === 70 &&
			this.firmware[0x55c8e] === 45
		) {
			this.firmware[0x55c8c] = 92;
		}

		// 1b. 5-second Screen Timeout @ 0x55C92 & Screensaver Timeout @ 0x55CA2
		if (
			(this.firmware[0x55c92] === 0x0f || this.firmware[0x55c92] === 0x05) &&
			this.firmware[0x55c93] === 0x00 &&
			this.firmware[0x55c94] === 0x1e &&
			this.firmware[0x55c95] === 0x00
		) {
			this.firmware[0x55c92] = 0x05;
			this.firmware[0x55ca2] = 0x05;
		}

		// 2. Ensure Theme 4 (Retro Gold -> +939) & Theme 3 (Sky Blue -> +1252) dispatch @ 0x3E4AE & 0x3E4B8
		if (
			(this.firmware[0x3e4ae] === 0x03 || this.firmware[0x3e4ae] === 0x04) &&
			this.firmware[0x3e4af] === 0x2a &&
			(this.firmware[0x3e4b8] === 0x03 || this.firmware[0x3e4b8] === 0x04) &&
			this.firmware[0x3e4b9] === 0x2a
		) {
			this.firmware[0x3e4ae] = 0x04;
			this.firmware[0x3e4b8] = 0x03;
		}

		// 3a. Fast Boot Animation (Mod 0 @ 0x2E516, 0x2E546, 0x2E54C)
		if (
			this.firmware[0x2e517] === 0x20 &&
			this.firmware[0x2e547] === 0x20 &&
			this.firmware[0x2e54d] === 0x1c
		) {
			this.firmware[0x2e516] = 0x14; // movs r0, #20
			this.firmware[0x2e546] = 0x05; // movs r0, #5
			this.firmware[0x2e54c] = 0xe4; // adds r4, r4, #3
		}

		// 3b. Fast Power-Off Animation (Mod 0 @ 0x4321E & 0x43246)
		if (
			this.firmware[0x4321f] === 0x20 &&
			this.firmware[0x43246] === 0x4f &&
			this.firmware[0x43249] === 0x70
		) {
			this.firmware[0x4321e] = 0x0f; // movs r0, #15
			this.firmware.set([0x4f, 0xf0, 0xfa, 0x00], 0x43246); // mov.w r0, #250
		}

		// 4. Fast Track Transition / AudioStart (80ms->15ms) & AudioStop/Pause/Resume/Skip (100ms->15ms) in Mod 33
		for (const off of [0xaf90c, 0xb0cd2, 0xb13c8, 0xb1402, 0xb149a]) {
			if (
				(this.firmware[off] === 0x50 || this.firmware[off] === 0x64 || this.firmware[off] === 0x0f) &&
				this.firmware[off + 1] === 0x20
			) {
				this.firmware[off] = 0x0f; // movs r0, #15
			}
		}

		// 5a. RockEQReduce9dB Attenuation Fix (Mod 33 @ 0xB200A)
		if (
			this.firmware[0xb200b] === 0x24 &&
			this.firmware[0xb200c] === 0x4f &&
			this.firmware[0xb200d] === 0xf0 &&
			this.firmware[0xb200f] === 0x0c
		) {
			this.firmware[0xb200a] = 0x06; // movs r4, #6 (-2.50 dB)
			this.firmware[0xb200e] = 0x0c; // mov.w r12, #12 (-2.50 dB)
		}

		// 5b. Unlock Stock 31-Band 24-bit Biquad EQ for 24-bit/32-bit PCM (Mod 0 @ 0x40392 & Mod 33 @ 0xAF79C)
		//     Changes `cmplt r0, #24` (18 28) -> `cmplt r0, #33` (21 28) inside `itt lt` after `cmp r1, #8` so DSD (>=8) still safely skips EQ!
		for (const off of [0x40392, 0xaf79c]) {
			if ((this.firmware[off] === 0x18 || this.firmware[off] === 0x21) && this.firmware[off + 1] === 0x28) {
				this.firmware[off] = 0x21;
			}
		}

		// 6a. Instant Single-Press Previous Track (Mod 27 @ 0x8BACE, RAM 0x0307F7CA): bge.n -> nop
		if (
			this.firmware[0x8bacc] === 0x07 &&
			this.firmware[0x8bacd] === 0x28 &&
			((this.firmware[0x8bace] === 0x10 && this.firmware[0x8bacf] === 0xda) ||
				(this.firmware[0x8bace] === 0x00 && this.firmware[0x8bacf] === 0xbf))
		) {
			this.firmware[0x8bace] = 0x00;
			this.firmware[0x8bacf] = 0xbf;
		}

		// 6b. 12-Second Fast-Forward / Rewind Scrubbing Step (Mod 27, 7 sites)
		for (const off of [0x87868, 0x8b3e8, 0x8b9d2, 0x8ba82, 0x8baf4, 0x8bb42, 0x8bcf2]) {
			if (
				this.firmware[off] === 0x4f &&
				this.firmware[off + 1] === 0xf4 &&
				(this.firmware[off + 2] === 0xfa || this.firmware[off + 2] === 0x3c) &&
				(this.firmware[off + 3] === 0x51 || this.firmware[off + 3] === 0x50)
			) {
				this.firmware[off + 2] = 0x3c; // 12032 ms
			}
		}

		// 7. Global Top Status Bar 3-Digit Battery % HUD + 11-Point Piecewise-Linear LiPo OCV Curve (Mod 0 V4.0.0)
		// 7a. Output icon x=245 -> x=200 (0x3E08A)
		if (this.firmware[0x3e08b] === 0x21 && (this.firmware[0x3e08a] === 0xf5 || this.firmware[0x3e08a] === 0xc8)) {
			this.firmware[0x3e08a] = 0xc8;
		}
		// 7b. MicroSD icon x=269 -> x=218 (0x3E250 & 0x3E34C)
		for (const off of [0x3e250, 0x3e34c]) {
			if (this.firmware[off] === 0x40 && this.firmware[off + 1] === 0xf2) {
				this.firmware[off + 2] = 0xda;
				this.firmware[off + 3] = 0x01;
			}
		}
		// 7c. Repeat Mode icon x=240 -> x=234 in Mod 27 (0x89E18 & 0x8A866)
		for (const off of [0x89e18, 0x8a866]) {
			if (this.firmware[off + 1] === 0x21 && (this.firmware[off] === 0xf0 || this.firmware[off] === 0xea)) {
				this.firmware[off] = 0xea;
			}
		}
		// 7d. StatusBar_Draw Region 1 @ 0x3E2AE (VMA 0x03064AE2, 112 bytes):
		//     Volume -> Draw3Digits (#291 base, DrawIcon 0x0306545A), SmoothStoreMV (0x03064B12),
		//     u8[11] LiPo OCV table (3450..4150 mV in 4mV steps @ 0x03064B26), and DrawBattPct tail (.chg/.chk/.draw_pct @ 0x03064B32)
		const statusBarReg1V400 = new Uint8Array([
			0xa0, 0x7c, 0x27, 0x26, 0x00, 0xf0, 0x01, 0xf8, 0x32, 0xe0, 0x10, 0xb5, 0x04, 0x46, 0x03, 0x25,
			0x0a, 0x22, 0xb4, 0xfb, 0xf2, 0xf3, 0x02, 0xfb, 0x13, 0x40, 0x1c, 0x46, 0x00, 0xf2, 0x23, 0x10,
			0x31, 0x46, 0x04, 0x22, 0x00, 0xf0, 0xa8, 0xfc, 0x08, 0x3e, 0x01, 0x3d, 0xf0, 0xd1, 0x10, 0xbd,
			0x80, 0x0a, 0x61, 0x68, 0x21, 0xb1, 0xca, 0x00, 0x52, 0x1a, 0x80, 0x18, 0x04, 0x30, 0xc0, 0x08,
			0x60, 0x60, 0x70, 0x47,
			// gLiPoOcvU8[12] @ 0x03064B26: [3450, 3602, 3670, 3714, 3750, 3786, 3830, 3890, 3962, 4050, 4150] mV
			0x00, 0x26, 0x37, 0x42, 0x4b, 0x54, 0x5f, 0x6e, 0x80, 0x96, 0xaf, 0x00,
			// .chg (0x03064B32), .chk (0x03064B38), .draw_pct (0x03064B40 -> b.n 0x03064AEC)
			0x9a, 0x42, 0x38, 0xbf, 0x1a, 0x46, 0x9a, 0x42, 0x04, 0xbf, 0x00, 0x2e, 0x30, 0xbd, 0x53, 0x1c,
			0x8b, 0x70, 0x10, 0x46, 0x40, 0xf2, 0x13, 0x16, 0xbd, 0xe8, 0x30, 0x40, 0xcd, 0xe7, 0x00, 0xbf
		]);
		this.firmware.set(statusBarReg1V400, 0x3e2ae);

		// 7e. StatusBar_Draw Region 2 @ 0x3E386 (VMA 0x03064BBA, 166 bytes):
		//     Battery Icon (#323 charging / #95 discharging) + 11-Point Piecewise-Linear LiPo OCV DrawBattPct (-90mV charging IR)
		const statusBarReg2V400 = new Uint8Array([
			0xef, 0xf7, 0xaf, 0xf8, 0x05, 0x46, 0x2c, 0x49, 0x08, 0x88, 0x00, 0x2d, 0x14, 0xbf, 0x00, 0xf2,
			0x43, 0x10, 0x5f, 0x30, 0x80, 0xb2, 0x4f, 0xf4, 0x90, 0x71, 0x04, 0x22, 0x00, 0xf0, 0x40, 0xfc,
			0x01, 0x26, 0x01, 0xe0, 0x00, 0xbf, 0x00, 0x26, 0x00, 0xf0, 0x0b, 0xf8, 0x3e, 0x20, 0x04, 0xf0,
			0x28, 0xfa, 0x01, 0x28, 0x18, 0xbf, 0x70, 0xbd, 0xa0, 0x7c, 0x27, 0x26, 0xff, 0xf7, 0x79, 0xff,
			0x70, 0xbd, 0x30, 0xb5, 0xef, 0xf7, 0x8d, 0xf8, 0x1c, 0x49, 0x4a, 0x68, 0x00, 0x28, 0x14, 0xbf,
			0x40, 0xf6, 0xd4, 0x53, 0x40, 0xf6, 0x7a, 0x53, 0xd2, 0x1a, 0x01, 0xdc, 0x00, 0x22, 0x14, 0xe0,
			0x92, 0x08, 0xaf, 0xf2, 0xfa, 0x03, 0x00, 0x24, 0x5d, 0x78, 0xaa, 0x42, 0x05, 0xd9, 0x01, 0x33,
			0x0a, 0x34, 0x64, 0x2c, 0xf8, 0xdb, 0x64, 0x22, 0x07, 0xe0, 0x1b, 0x78, 0xd2, 0x1a, 0xed, 0x1a,
			0x0a, 0x23, 0x5a, 0x43, 0xb2, 0xfb, 0xf5, 0xf2, 0x12, 0x19, 0x8b, 0x78, 0x00, 0x2b, 0x3f, 0xf4,
			0x7a, 0xaf, 0x01, 0x3b, 0x00, 0x28, 0x7f, 0xf4, 0x6f, 0xaf, 0xd0, 0x1a, 0x02, 0xdd, 0x0a, 0x28,
			0xb8, 0xbf, 0x1a, 0x46, 0x6b, 0xe7
		]);
		this.firmware.set(statusBarReg2V400, 0x3e386);

		// 7f. Call SmoothStoreMV (0x03064B12) from Battery_PollADC (0x3FD0A, VMA 0x0306653E)
		this.firmware.set([0xfe, 0xf7, 0xe8, 0xfa], 0x3fd0a);

		// 7g. Linearized LiPo 4-Bar Threshold Table (0x55CB4) & Post-Charge 4-Bar Threshold (0x3FC80 -> 3910mV)
		const lipoThresholds = [3450, 3530, 3640, 3760, 3910];
		for (let i = 0; i < 5; i++) {
			view.setUint16(0x55cb4 + i * 2, lipoThresholds[i], true);
		}
		if (this.firmware[0x3fc80] === 0x40 && this.firmware[0x3fc81] === 0xf6) {
			this.firmware[0x3fc82] = 0x46;
			this.firmware[0x3fc83] = 0x70;
		}

		// 7h. BuildShuffleTable Bounds Clamp (Mod 33 @ 0xAEBFE, RAM 0x03087D26)
		if (
			(this.firmware[0xaebfe] === 0xa9 && this.firmware[0xaebff] === 0x42) ||
			(this.firmware[0xaebfe] === 0xb5 && this.firmware[0xaebff] === 0xf5)
		) {
			this.firmware.set(
				[
					0xb5, 0xf5, 0x00, 0x5f, 0x88, 0xbf, 0x4f, 0xf4, 0x00, 0x55,
					0xa9, 0x42, 0x24, 0xbf, 0xb4, 0xf8, 0x02, 0x90, 0x34, 0xf8, 0x15, 0x80
				],
				0xaebfe
			);
		}

		// 7i. FAT32/exFAT Hardware Watchdog Kick in ReadDirEntryFromSector (Mod 0 @ 0x32392, RAM 0x03058BC6 -> bl 0x0306228C)
		if (
			(this.firmware[0x32392] === 0x0c && this.firmware[0x32393] === 0xd0) ||
			(this.firmware[0x32392] === 0x0a && this.firmware[0x32393] === 0xd0)
		) {
			this.firmware.set(
				[
					0x0a, 0xd0, 0x20, 0x68, 0x40, 0x1c, 0x08, 0xbf, 0x20, 0x70,
					0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf,
					0x09, 0xf0, 0x55, 0xfb // bl 0x0306228c (Watchdog_Clear)
				],
				0x32392
			);
		}

		// 7o. Firmware Version String Update ("4.0.0" -> "4.0.1" in Mod 32 About Screen @ 0x99BA6 & 0x99BBE)
		if (this.firmware[0x99b9e] === 0x34 && this.firmware[0x99bb6] === 0x34) {
			this.firmware[0x99ba6] = 0x31; // '1'
			this.firmware[0x99bbe] = 0x31; // '1'
		}

		// 7q. Mod 9 USB DAC/DATA Detection Prompt Improvements (0x7F62A, 0x7F668, 0x7F670, 0x7F6EC, 0x7F7CE):
		//     - 4.0s timeout (400 ticks — safely under Linux xHCI's 5s GET_DESCRIPTOR timeout!) & DATA fallback (r7 = 0) on timeout
		//     - Play on DATA keeps stock 0x7F696 (movs r7, #0 -> immediate DATA); Play on DAC returns r7 = 1
		//     - Back key (0x7F668 / 0x7F670) branches to 0x7F708 (movs r7, #2 -> True Charge-Only Cancel: USB_DetectStop + SendMsg(10))
		//     - Instant toggle skipping the 5-frame animation loop (uses freed space at 0x7F6F8..0x7F70B for Cancel exit + Back stub)
		if (
			this.firmware[0x7f62a] === 0xb0 &&
			this.firmware[0x7f62b] === 0xf5 &&
			(this.firmware[0x7f62c] === 0x96 || this.firmware[0x7f62c] === 0x7a || this.firmware[0x7f62c] === 0xc8) &&
			this.firmware[0x7f62d] === 0x7f
		) {
			this.firmware.set([0xb0, 0xf5, 0xc8, 0x7f], 0x7f62a); // 0x0307e31e: cmp.w r0, #400 (4.0s)
			this.firmware.set([0x00, 0x27], 0x7f630); // 0x0307e324: movs r7, #0 (DATA fallback on timeout)
			this.firmware.set([0x4e, 0xd0], 0x7f668); // 0x0307e35c: Back -> beq.n 0x0307e3fc (Charge-Only Cancel)
			this.firmware.set([0x4a, 0xd0], 0x7f670); // 0x0307e364: Back -> beq.n 0x0307e3fc (Charge-Only Cancel)
			this.firmware.set([0x00, 0x27], 0x7f696); // 0x0307e38a: Play on DATA -> movs r7, #0 (immediate DATA!)
			this.firmware.set(
				[
					0xb8, 0xf1, 0x02, 0x0f, // 0x0307e3e0: cmp.w r8, #2
					0x0c, 0xbf,             // 0x0307e3e4: ite eq
					0x00, 0x24,             // 0x0307e3e6: moveq r4, #0
					0x04, 0x24,             // 0x0307e3e8: movne r4, #4
					0x10, 0xe0,             // 0x0307e3ea: b.n 0x307e40e (skip 5-frame loop)
					// Charge-Only Cancel handler @ 0x0307e3ec (foff 0x7f6f8, 16 bytes):
					0xea, 0xf7, 0xff, 0xf9, // bl 0x030687ee (USB_DetectStop)
					0x03, 0xb0,             // add sp, #12
					0x0a, 0x20,             // movs r0, #10 (Msg 10 -> exit to MainMenu/Charge)
					0xbd, 0xe8, 0xf0, 0x40, // pop.w {r4-r7, lr}
					0xea, 0xf7, 0xf0, 0xbd, // b.w 0x03068fdc (SendMsg)
					// Back key Charge-Only return stub @ 0x0307e3fc (foff 0x7f708, 4 bytes):
					0x02, 0x27,             // movs r7, #2 (Charge-Only Cancel)
					0x2f, 0xe0              // b.n 0x0307e460 (exit prompt loop)
				],
				0x7f6ec
			);
			this.firmware.set([0x93, 0xe7], 0x7f7ce); // 0x0307e4c2: b.n 0x0307e3ec (r0 == 2 -> Charge-Only Cancel)
		}

		// 7r. Audit 1 Battery Breakthrough: FREQ_TABLE (0x05110C) Overclock Fix + Screen-ON __WFI (0x418C6)
		//     Stock Bit 3 (permanently leaked at boot!) + Bit 4 (+48M) break integer PLL divisibility on every codec,
		//     forcing hardware PLL to 1.34-1.44 GHz and overclocking Core A to 205-232 MHz with SRAM overdrive ON!
		const M = 1_000_000;
		const freqFixes: Array<[number, [number, number, number, number, number, number]]> = [
			[1, [96 * M, 96 * M, 96 * M, 48 * M, 0, 0]],         // Idle/Min Clamp
			[3, [0, 0, 0, 0, 0, 0]],                             // Neutralize permanently leaked Bit 3
			[4, [0, 0, 0, 0, 0, 0]],                             // Neutralize additive Bit 4 (+48M PLL breaker)
			[5, [192 * M, 96 * M, 96 * M, 48 * M, 192 * M, 192 * M]],  // MP3 <=128k (PLL 1392M->192M, CoreA 232M->96M, clean 192%96==0)
			[6, [192 * M, 96 * M, 96 * M, 48 * M, 192 * M, 192 * M]],  // MP3 >128k
			[7, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]], // Opus low (PLL 1392M->300M, CoreA 232M->100M)
			[8, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]], // Opus high
			[9, [192 * M, 96 * M, 96 * M, 48 * M, 192 * M, 192 * M]],  // WAV (PLL 1440M->192M, CoreB 480M->192M, clean 192%96==0)
			[10, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]], // AAC
			[11, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]],
			[12, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]],
			[13, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]],
			[14, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]], // OGG Vorbis (16-bit Tremor)
			[15, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]],
			[16, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]],
			[17, [300 * M, 100 * M, 100 * M, 50 * M, 300 * M, 300 * M]],
			[18, [480 * M, 160 * M, 160 * M, 80 * M, 480 * M, 480 * M]], // APE (PLL 1440M->480M, CoreA 205M->160M)
			[19, [400 * M, 100 * M, 100 * M, 50 * M, 400 * M, 400 * M]], // FLAC (PLL 1344M->400M, CoreA 224M->100M)
			[20, [480 * M, 160 * M, 160 * M, 80 * M, 480 * M, 480 * M]], // ALAC
			[21, [480 * M, 160 * M, 160 * M, 80 * M, 480 * M, 480 * M]], // DFF
			[22, [480 * M, 160 * M, 160 * M, 80 * M, 480 * M, 480 * M]], // DSF
			[23, [0, 0, 0, 0, 0, 0]],                            // EQ <=48k: avoid breaking PLL divisibility
			[24, [0, 0, 0, 0, 0, 0]],                            // EQ <=88.2k: avoid breaking PLL divisibility
			[25, [0, 0, 0, 0, 0, 0]]                             // EQ >88.2k: avoid breaking PLL divisibility
		];
		if (view.getUint32(0x5110c + 28, true) === 1) {
			for (const [row, vals] of freqFixes) {
				const base = 0x5110c + row * 28;
				if (view.getUint32(base, true) === row) {
					for (let c = 0; c < 6; c++) view.setUint32(base + 4 + c * 4, vals[c], true);
				}
			}
		}
		// Screen-ON __WFI Enable (Mod 0 @ 0x418C6, VMA 0x030680FA): bne.n 0x306810e (08 d1) -> nop (00 bf)
		if (
			this.firmware[0x418c4] === 0x01 &&
			this.firmware[0x418c5] === 0x28 &&
			((this.firmware[0x418c6] === 0x08 && this.firmware[0x418c7] === 0xd1) ||
				(this.firmware[0x418c6] === 0x00 && this.firmware[0x418c7] === 0xbf))
		) {
			this.firmware.set([0x00, 0xbf], 0x418c6);
		}

		// 7s. Audit 3 Dumb Wall-Charger USB OTG PHY Leak Fix (Mod 0 USB_DetectPoll @ 0x42028 & 0x4203C):
		//     - Allow status==2 (USBSusp) to hit the 3s timeout instead of looping forever
		//     - On 3s timeout, call USB_DetectStop (0x030687EE) to shut down USB PHY, clocks, and IRQ 21
		if (
			(this.firmware[0x42028] === 0x02 && this.firmware[0x42029] === 0x28) ||
			(this.firmware[0x42028] === 0x00 && this.firmware[0x42029] === 0xbf)
		) {
			this.firmware.set([0x00, 0xbf, 0x00, 0xbf], 0x42028); // nop; nop (remove status==2 timeout bypass)
			this.firmware.set([0xff, 0xf7, 0xbd, 0xff, 0x00, 0xbf, 0x00, 0xbf], 0x4203c); // bl 0x030687ee (USB_DetectStop); nop; nop
		}

		// 7t. Power Off Settings -> 3rd Entry: "Restart / Update" (Mod 32 @ 0x9D838 & 0x9E288 + Mod 21 @ 0x8131A + StrTbl [318]/[326]/[378]):
		//     Repurposes dormant E-Book leaf [378] as a 3rd child of Power Off Settings [318] (below Sleep Timer & Idle Power Off).
		//     Mod 32 stub switches to Win 0 (MainMenu / Mod 21) with magic arg[0]=0x55, saving gSysConfig(1) on exit.
		//     Mod 21 MainMenuInit (0x0307B49E) detects arg[0]==0x55 and branches directly into Rockchip's native 304-byte
		//     SysReboot (0x0307B65E): stops audio/codec/LCD/DMA, unmounts FS, writes "NanoCRebootFlag\0" to 0x0309FFF0
		//     (so Mod 1 stays powered ON on battery instead of shutting down), resets PLL/NVIC/CRU/GRF cleanly, remaps
		//     BootROM (0x0305302E(0)), and fires Cortex-M3 SCB->AIRCR = 0x05FA0007 (SYSRESETREQ).
		//     On reboot, Mod 1 scans internal NAND root for ECHOMINI.IMG / HIFIEC00..97.IMG and launches FW updater if
		//     present, or cleanly restarts into the OS otherwise.
		if (
			this.firmware.length > 0x9e2d8 &&
			(view.getUint32(0x9d838, true) === 0x06be || view.getUint32(0x9d838, true) === 0x0c90) &&
			((this.firmware[0x8131a] === 0x05 && this.firmware[0x8131b] === 0x28) ||
				(this.firmware[0x8131a] === 0x55 && this.firmware[0x8131b] === 0x28))
		) {
			// Redirect Mod 32 switch table entry for menu_id 378 (idx 144 @ 0x9D838) -> 0x0307F62C + 0x0C90 = 0x030802BC (foff 0x9E288)
			view.setUint32(0x9d838, 0x0c90, true);
			// Install 24-byte Win_Switch(0, &0x55) stub inside dead FM/E-Book setter cave @ 0x9E288 (VMA 0x030802BC)
			const restartStub = new Uint8Array([
				0xb8, 0x20,             // 0x030802bc: movs r0, #184 (0xb8)
				0xe8, 0xf7, 0x8d, 0xfe, // 0x030802be: bl 0x03068fdc (SendMsg(184) -> close Settings menu)
				0x55, 0x20,             // 0x030802c2: movs r0, #0x55 (magic Restart / Update arg)
				0x08, 0x90,             // 0x030802c4: str r0, [sp, #32]
				0x08, 0xa9,             // 0x030802c6: add r1, sp, #32
				0x00, 0x20,             // 0x030802c8: movs r0, #0 (Win 0 = MainMenu = Mod 21)
				0xe8, 0xf7, 0x9c, 0xff, // 0x030802ca: bl 0x03069206 (Win_Switch(0, sp+32))
				0x01, 0x25,             // 0x030802ce: movs r5, #1 (exit Mod 32 immediately)
				0xff, 0xf7, 0x0b, 0xbd  // 0x030802d0: b.w 0x0307fcea (SaveSysConfig(1) & return 1)
			]);
			this.firmware.set(restartStub, 0x9e288);
			// Hook Mod 21 MainMenuInit @ 0x0307B49E (foff 0x8131A): if arg[0]==0x55 -> beq.w 0x0307B65E (native SysReboot)
			this.firmware.set([0x55, 0x28, 0x00, 0xf0, 0xdd, 0x80, 0x00, 0xbf], 0x8131a);
			// Wire StrTbl [318] Power Off Settings -> 3rd child [378] in English (2) and Japanese (3)
			if (this.getLanguageCount() === 21) {
				const labels: Record<number, string> = { 2: 'Restart / Update', 3: '再起動 / 更新' };
				for (const lang of [2, 3]) {
					const base = this.getLanguageTableOffset(lang);
					const p318 = base + 318 * STRING_RECORD_STRIDE;
					view.setUint16(p318 + 7 * 2, 3, true);   // num_children = 3
					view.setUint16(p318 + 10 * 2, 378, true); // child_ids[2] = 378
					const c326 = base + 326 * STRING_RECORD_STRIDE;
					view.setUint16(c326 + 5 * 2, 378, true); // next_sibling_id = 378
					const c378 = base + 378 * STRING_RECORD_STRIDE;
					view.setUint16(c378 + 0 * 2, 378, true);    // id = 378
					view.setUint16(c378 + 1 * 2, 318, true);    // parent_id = 318
					view.setUint16(c378 + 2 * 2, 2, true);      // child_index = 2
					view.setUint16(c378 + 3 * 2, 0xffff, true); // first_child_id = none
					view.setUint16(c378 + 4 * 2, 326, true);    // prev_sibling_id = 326
					view.setUint16(c378 + 5 * 2, 0xffff, true); // next_sibling_id = none
					view.setUint16(c378 + 7 * 2, 0, true);      // num_children = 0 (leaf)
					for (let k = 8; k < 29; k++) view.setUint16(c378 + k * 2, 0xffff, true);
					// Clear and write UTF-16LE label (+58..+257)
					this.firmware.fill(0, c378 + 58, c378 + STRING_RECORD_STRIDE);
					const txt = labels[lang];
					for (let j = 0; j < txt.length; j++) {
						view.setUint16(c378 + 58 + j * 2, txt.charCodeAt(j), true);
					}
				}
			}
		}

		// 7u. USB DAC Quiet Volume & Broken UAC 1.0 Feature Unit Fix (Mod 11 + Mod 0 + Mod 32):
		//     Stock Mod 11 reported UAC 1.0 GET_MIN=0x8000 (-128 dB), GET_MAX=0x80FF (-127 dB), GET_CUR=0x80FF (-127 dB),
		//     breaking host OS mixers (ALSA/PipeWire/Android/Windows) and only accepting 0x8000..0x80FF in SET_CUR.
		//     Meanwhile Mod 32 FactoryReset defaulted USB DAC hardware volume gSysConfig[20] to 40/120 (-41 dB) and
		//     Mod 0 CS43131_SetVolume_UsbDac (0x03062000) capped 120/120 at -1.0 dB (reg=2) instead of 0.0 dB (reg=0).
		//     Fixes (keeping Mod 11 PCM scaler @ 0x0307CB38 active, no bypass):
		//       - UAC Feature Unit: GET_MIN=-60.0 dB (0xC400), GET_MAX=0.0 dB (0x0000), GET_RES=1.0 dB (0x0100),
		//         GET_CUR returns actual current signed 8.8 dB from [0x0301E9A0] ((vol - 60) << 8)
		//       - UAC SET_CUR @ 0x0307C788: decodes signed 16-bit LE UAC dB (-60..0 dB) -> [0x0301E9A0] = 0..60 cleanly
		//       - Mod 0 CS43131_SetVolume_UsbDac @ 0x03062042..0x03062049: 120 - vol (true 0.0 dB full scale at 120/120)
		//       - Mod 32 FactoryReset @ 0x0307E5E8: default gSysConfig[20] = 100/120 (-10 dB) instead of 40/120 (-41 dB)
		if (
			this.firmware.length > 0x9c5b8 &&
			((this.firmware[0x7d9f2] === 0x48 && this.firmware[0x7d9f3] === 0xf2 && this.firmware[0x7d9f4] === 0xff && this.firmware[0x7d9f5] === 0x01) ||
				(this.firmware[0x7d9f2] === 0x40 && this.firmware[0x7d9f3] === 0xf2 && this.firmware[0x7d9f4] === 0x00 && this.firmware[0x7d9f5] === 0x01))
		) {
			// 1. Mod 11 GET_MAX (0x0307C912, foff 0x7D9F2): movw r1, #0x80ff -> movw r1, #0x0000 (0.00 dB)
			this.firmware.set([0x40, 0xf2, 0x00, 0x01], 0x7d9f2);
			// 2. Mod 11 GET_CUR branch target (0x0307C932, foff 0x7DA12): beq 0x0307c94c -> beq 0x0307c94a
			this.firmware.set([0x0a, 0xd0], 0x7da12);
			// 3. Mod 11 GET_RES (0x0307C940..0x0307C949) + GET_CUR (0x0307C94A..0x0307C953), foff 0x7DA20..0x7DA33
			this.firmware.set(
				[
					0x40, 0xf2, 0x00, 0x10, // 0x0307c940: movw r0, #0x0100 (1.00 dB resolution)
					0x00, 0x90,             // 0x0307c944: str r0, [sp, #0]
					0x0b, 0xe0,             // 0x0307c946: b.n 0x0307c960 (send 2 bytes from sp)
					0x00, 0xbf,             // 0x0307c948: nop
					0x69, 0x4a,             // 0x0307c94a: ldr r2, [pc, #0x1a4] ([0x0307caf0] = 0x0301e9a0)
					0x10, 0x78,             // 0x0307c94c: ldrb r0, [r2, #0]    (current vol 0..60, init 60)
					0x3c, 0x38,             // 0x0307c94e: subs r0, #60         (-60..0)
					0x00, 0x02,             // 0x0307c950: lsls r0, r0, #8      (signed 8.8 dB: 0xC400..0x0000)
					0x00, 0x90              // 0x0307c952: str r0, [sp, #0]     -> falls into 0x0307c954 send
				],
				0x7da20
			);
			// 4. Mod 11 GET_MIN (0x0307C96A, foff 0x7DA4A): mov.w r0, #0x8000 -> movw r0, #0xc400 (-60.00 dB)
			this.firmware.set([0x4c, 0xf2, 0x00, 0x40], 0x7da4a);
			// 5. Mod 11 SET_CUR (0x0307C788..0x0307C7F1, foff 0x7D868..0x7D8D1, 106 bytes)
			const setCurCode = new Uint8Array([
				0x40, 0x68,             // 0x0307c788: ldr r0, [r0, #4]      (USB data ptr)
				0xb0, 0xf9, 0x00, 0x00, // 0x0307c78a: ldrsh.w r0, [r0, #0]  (signed 16-bit LE UAC dB)
				0x43, 0xf6, 0x80, 0x41, // 0x0307c78e: movw r1, #0x3c80      (+60.5 dB for round-to-nearest)
				0x40, 0x18,             // 0x0307c792: adds r0, r0, r1       (0xC400->128, 0x0000->15488)
				0x00, 0x28,             // 0x0307c794: cmp r0, #0
				0xb8, 0xbf,             // 0x0307c796: it lt
				0x00, 0x20,             // 0x0307c798: movlt r0, #0          (clamp <= -60 dB / 0x8000 to 0)
				0x00, 0x12,             // 0x0307c79a: asrs r0, r0, #8       (0..60)
				0x3c, 0x28,             // 0x0307c79c: cmp r0, #60
				0xc8, 0xbf,             // 0x0307c79e: it gt
				0x3c, 0x20,             // 0x0307c7a0: movgt r0, #60         (clamp >= 0 dB to 60)
				0x10, 0x70,             // 0x0307c7a2: strb r0, [r2, #0]     ([0x0301e9a0] = 0..60)
				0x00, 0x28,             // 0x0307c7a4: cmp r0, #0
				0x0c, 0xbf,             // 0x0307c7a6: ite eq
				0x00, 0x25,             // 0x0307c7a8: moveq r5, #0
				0x64, 0x25,             // 0x0307c7aa: movne r5, #100
				0x25, 0x70,             // 0x0307c7ac: strb r5, [r4, #0]
				0x53, 0x60,             // 0x0307c7ae: str r3, [r2, #4]      ([0x0301e9a4] = 1)
				0x70, 0xbd              // 0x0307c7b0: pop {r4, r5, r6, pc}
			]);
			this.firmware.set(setCurCode, 0x7d868);
			for (let p = 0x7d868 + setCurCode.length; p < 0x7d8d2; p += 2) {
				this.firmware[p] = 0x00;
				this.firmware[p + 1] = 0xbf; // nop padding
			}
			// 6. Mod 0 CS43131_SetVolume_UsbDac (0x03062042..0x03062049, foff 0x3B80E..0x3B815):
			//    vol=4: 0x79 -> 0x77, vol>=5: rsb r4, r0, #122 -> #120 (true 0.0 dB at 120/120)
			if (
				(this.firmware[0x3b80e] === 0x79 || this.firmware[0x3b80e] === 0x77) &&
				this.firmware[0x3b80f] === 0x24 &&
				this.firmware[0x3b812] === 0xc0 &&
				this.firmware[0x3b813] === 0xf1 &&
				(this.firmware[0x3b814] === 0x7a || this.firmware[0x3b814] === 0x78) &&
				this.firmware[0x3b815] === 0x04
			) {
				this.firmware[0x3b80e] = 0x77;
				this.firmware[0x3b814] = 0x78;
			}
			// 7. Mod 32 FactoryReset gSysConfig[20] (0x0307E5E8, foff 0x9C5B4): default 40 -> 100 (-10 dB)
			if (
				(this.firmware[0x9c5b4] === 0x28 || this.firmware[0x9c5b4] === 0x64) &&
				this.firmware[0x9c5b5] === 0x20 &&
				this.firmware[0x9c5b6] === 0x28 &&
				this.firmware[0x9c5b7] === 0x75
			) {
				this.firmware[0x9c5b4] = 0x64;
			}
		}

		// 7v. Bluetooth & Top-Bar Overlapping Text + BT Sudden Shutdown / Crash Fixes (Mod 0 + Mod 27 + Mod 32 + Mod 84):
		//     Overlapping Text Fixes:
		//       1. Confine all 15 top-bar header DrawStringInRect calls (Mod 84 x4, Mod 27 x4, Mod 32 x7)
		//          from (x=0, w=320) -> (x=65, w=134) [x=65..198], strictly between the headphone icon (x=49..63)
		//          and the Bluetooth status icon (x=200..210); also fix Mod 84 header h=12 -> h=16 (no descender clip).
		//       2. Mod 84 marquee text width (0x0307B870, foff 0x91694): add.w r5, r9, #101 -> #99 (x=28..127 = 100px,
		//          matching fw_pic[141] SEL_ICONPART0 erase strip width=100px so zero edge ghost pixels remain).
		//       3. Mod 84 marquee scroll fg color (0x0307BEA8, foff 0x91CCC): ldr r0, [pc, #700] ([0x0301C062] unselected)
		//          -> ldr r0, [pc, #708] ([0x0301C060] selected) so scrolling BT names render in selected highlight color.
		//       4. Mod 84 empty scan list guard (0x0307BB54..0x0307BB69, foff 0x91978..0x9198D): bail out to 0x0307BB4E
		//          (-> 0x0307BE18) when device_count == 0 so empty scan list never draws a ghost row 0.
		//     Sudden Shutdown / SRAM-Corruption Fixes:
		//       5. Mod 0 CQO name parser (0x03067C12..0x03067C2D, foff 0x413DE..0x413F9) &
		//          Mod 84 CQO name parser (0x0307CC7C..0x0307CC97, foff 0x92AA0..0x92ABB):
		//          signed length calculation; reject <= 0 (fixes <6 / UART-glitch uxth 65530..65535 64KB SRAM wipe)
		//          and > 93, and clamp > 31 -> 31 so gSysConfig[808..839] never overflows into gSysConfig[840+].
		//       6. Mod 84 CS scan packet parser (0x0307CA6A..0x0307CA71, foff 0x9288E..0x92895):
		//          reject len <= 6 via ble.n 0x0307CB04 so short/malformed CS00..CS06 packets cannot underflow
		//          uxth to 65530..65535 and wipe SRAM during scanning.
		//       7. Mod 84 CLOK paired list write (0x0307C8E4..0x0307C901, foff 0x92708..0x92725):
		//          replace redundant pre-zero loop with paired_count >= 6 clamp to slot 5 so pairing a 7th+ device
		//          never overflows gSysConfig[580..807] into active name/flags [808..845].
		//       8. Mod 0 low-battery cutoff debounce (0x030665AE, foff 0x3FD7A):
		//          raise consecutive <3450mV sample count from 20 (~2s) -> 60 (~6s) to ride out transient BT TX dips.
		if (this.firmware.length > 0x9e050) {
			// 7v.1 Top-bar header rects -> x=65 (0x41), w=134 (0x86), plus Mod 84 h=12 -> h=16
			const topBarHeaderSites: Array<[number, number, number?]> = [
				// Mod 84 (Paired Devices / Scan Devices / Scanning... / Connecting...)
				[0x916ea, 0x916f0, 0x916e8],
				[0x91712, 0x91716, 0x9170e],
				[0x917f6, 0x917fc, 0x917f4],
				[0x9180c, 0x91812, 0x9180a],
				// Mod 27 (Bluetooth Volume / Player Volume banners)
				[0x8adbe, 0x8adc4],
				[0x8add4, 0x8adda],
				[0x8aed4, 0x8aeda],
				[0x8aeea, 0x8aef0],
				// Mod 32 (Settings / Playback Settings / Submenus / Volume Limit / Custom EQ)
				[0x9a392, 0x9a398],
				[0x9a3b2, 0x9a3b8],
				[0x9a3c8, 0x9a3d2],
				[0x9aa0c, 0x9aa12],
				[0x9aa42, 0x9aa48],
				[0x9d2f2, 0x9d2f8],
				[0x9e040, 0x9e046]
			];
			for (const [wOff, xOff, hOff] of topBarHeaderSites) {
				const isStockW =
					this.firmware[wOff] === 0x4f &&
					this.firmware[wOff + 1] === 0xf4 &&
					this.firmware[wOff + 2] === 0xa0 &&
					this.firmware[wOff + 3] === 0x72;
				const isPatchedW =
					this.firmware[wOff] === 0x4f &&
					this.firmware[wOff + 1] === 0xf0 &&
					this.firmware[wOff + 2] === 0x86 &&
					this.firmware[wOff + 3] === 0x02;
				if (
					(isStockW || isPatchedW) &&
					(this.firmware[xOff] === 0x00 || this.firmware[xOff] === 0x41) &&
					this.firmware[xOff + 1] === 0x20
				) {
					this.firmware.set([0x4f, 0xf0, 0x86, 0x02], wOff); // mov.w r2, #134
					this.firmware.set([0x41, 0x20], xOff);             // movs r0, #65
					if (
						hOff !== undefined &&
						(this.firmware[hOff] === 0x0c || this.firmware[hOff] === 0x10) &&
						this.firmware[hOff + 1] === 0x23
					) {
						this.firmware[hOff] = 0x10; // movs r3, #16
					}
				}
			}

			// 7v.2 Mod 84 marquee text x1 = 28 + 99 = 127 (100px inclusive, matches pic[141] 100px erase strip)
			if (
				this.firmware[0x91694] === 0x09 &&
				this.firmware[0x91695] === 0xf1 &&
				(this.firmware[0x91696] === 0x65 || this.firmware[0x91696] === 0x63) &&
				this.firmware[0x91697] === 0x05
			) {
				this.firmware[0x91696] = 0x63; // add.w r5, r9, #99
			}

			// 7v.3 Mod 84 marquee scroll fg color -> [0x0307C170] = 0x0301C060 (selected color)
			if ((this.firmware[0x91ccc] === 0xaf || this.firmware[0x91ccc] === 0xb1) && this.firmware[0x91ccd] === 0x48) {
				this.firmware[0x91ccc] = 0xb1; // ldr r0, [pc, #708]
			}

			// 7v.4 Mod 84 empty scan list guard (0x0307BB54..0x0307BB69, foff 0x91978..0x9198D)
			if (
				this.firmware[0x91978] === 0x7a &&
				this.firmware[0x91979] === 0x48 &&
				((this.firmware[0x9197e] === 0x90 && this.firmware[0x9197f] === 0xf9) ||
					(this.firmware[0x9197e] === 0x01 && this.firmware[0x9197f] === 0x78))
			) {
				this.firmware.set(
					[
						0x7a, 0x48,             // 0x0307bb54: ldr r0, [pc, #488] ([0x0307bd40] = 0x0301e6d8)
						0x8f, 0x22,             // 0x0307bb56: movs r2, #143
						0x17, 0x27,             // 0x0307bb58: movs r7, #23
						0x01, 0x78,             // 0x0307bb5a: ldrb r1, [r0, #0]  (device_count)
						0x00, 0x29,             // 0x0307bb5c: cmp r1, #0
						0xf6, 0xd0,             // 0x0307bb5e: beq.n 0x0307bb4e   (-> b.w 0x0307be18, skip row draw!)
						0x06, 0x29,             // 0x0307bb60: cmp r1, #6
						0x76, 0xdc,             // 0x0307bb62: bgt.n 0x0307bc52   (multi-page list)
						0xdf, 0xf8, 0xb0, 0xb1, // 0x0307bb64: ldr.w r11, [pc, #432] ([0x0307bd18] = 0x0301c062)
						0x06, 0x46              // 0x0307bb68: mov r6, r0
					],
					0x91978
				);
			}

			// 7v.5a Mod 0 CQO name length validation & clamp (0x03067C12..0x03067C2D, foff 0x413DE..0x413F9, 28 bytes)
			if (
				this.firmware[0x413da] === 0x01 &&
				this.firmware[0x413db] === 0x79 &&
				((this.firmware[0x413de] === 0x00 && this.firmware[0x413df] === 0x22) ||
					(this.firmware[0x413de] === 0x30 && this.firmware[0x413df] === 0x38))
			) {
				this.firmware.set(
					[
						0x30, 0x38, // 0x03067c12: subs r0, #48       (d0 - '0')
						0x36, 0x39, // 0x03067c14: subs r1, #54       (d1 - '0' - 6)
						0x0a, 0x22, // 0x03067c16: movs r2, #10
						0x50, 0x43, // 0x03067c18: muls r0, r2
						0x41, 0x18, // 0x03067c1a: adds r1, r0, r1    (signed len - 6)
						0x3c, 0xdd, // 0x03067c1c: ble.n 0x03067c98   (reject <= 0 / <6 underflow / glitch)
						0x5d, 0x29, // 0x03067c1e: cmp r1, #93
						0x3a, 0xdc, // 0x03067c20: bgt.n 0x03067c98   (reject > 93 garbage)
						0x1f, 0x29, // 0x03067c22: cmp r1, #31
						0xc8, 0xbf, // 0x03067c24: it gt
						0x1f, 0x21, // 0x03067c26: movgt r1, #31      (clamp to 31B + NUL in gSysConfig[808..839])
						0x00, 0x22, // 0x03067c28: movs r2, #0
						0x00, 0x23, // 0x03067c2a: movs r3, #0
						0x00, 0x20  // 0x03067c2c: movs r0, #0
					],
					0x413de
				);
			}

			// 7v.5b Mod 84 CQO name length validation & clamp (0x0307CC7C..0x0307CC97, foff 0x92AA0..0x92ABB, 28 bytes)
			if (
				this.firmware[0x92a9c] === 0xe8 &&
				this.firmware[0x92a9d] === 0x78 &&
				this.firmware[0x92aa0] === 0x30 &&
				this.firmware[0x92aa1] === 0x38 &&
				((this.firmware[0x92aa2] === 0x00 && this.firmware[0x92aa3] === 0xeb) ||
					(this.firmware[0x92aa2] === 0x36 && this.firmware[0x92aa3] === 0x39))
			) {
				this.firmware.set(
					[
						0x30, 0x38, // 0x0307cc7c: subs r0, #48       (d0 - '0')
						0x36, 0x39, // 0x0307cc7e: subs r1, #54       (d1 - '0' - 6)
						0x0a, 0x22, // 0x0307cc80: movs r2, #10
						0x50, 0x43, // 0x0307cc82: muls r0, r2
						0x41, 0x18, // 0x0307cc84: adds r1, r0, r1    (signed len - 6)
						0x42, 0xdd, // 0x0307cc86: ble.n 0x0307cd0e   (reject <= 0 / <6 underflow / glitch)
						0x5d, 0x29, // 0x0307cc88: cmp r1, #93
						0x40, 0xdc, // 0x0307cc8a: bgt.n 0x0307cd0e   (reject > 93 garbage)
						0x1f, 0x29, // 0x0307cc8c: cmp r1, #31
						0xc8, 0xbf, // 0x0307cc8e: it gt
						0x1f, 0x21, // 0x0307cc90: movgt r1, #31      (clamp to 31B + NUL in gSysConfig[808..839])
						0x00, 0x22, // 0x0307cc92: movs r2, #0
						0x00, 0x23, // 0x0307cc94: movs r3, #0
						0x00, 0x20  // 0x0307cc96: movs r0, #0
					],
					0x92aa0
				);
			}

			// 7v.6 Mod 84 CS scan packet < 6 length underflow guard (0x0307CA6A..0x0307CA71, foff 0x9288E..0x92895)
			if (
				this.firmware[0x9288e] === 0x80 &&
				this.firmware[0x9288f] === 0x1f &&
				((this.firmware[0x92890] === 0x02 && this.firmware[0x92891] === 0x04) ||
					(this.firmware[0x92890] === 0x4a && this.firmware[0x92891] === 0xdd))
			) {
				this.firmware.set(
					[
						0x80, 0x1f, // 0x0307ca6a: subs r0, r0, #6
						0x4a, 0xdd, // 0x0307ca6c: ble.n 0x0307cb04 (reject len 0..6, preventing 65530..65535 SRAM wipe!)
						0x02, 0x46, // 0x0307ca6e: mov r2, r0       (1..31 guaranteed)
						0x00, 0xbf  // 0x0307ca70: nop
					],
					0x9288e
				);
			}

			// 7v.7 Mod 84 CLOK paired list >= 6 slot overflow clamp (0x0307C8E4..0x0307C901, foff 0x92708..0x92725)
			if (
				this.firmware[0x92708] === 0x97 &&
				this.firmware[0x92709] === 0xf8 &&
				((this.firmware[0x9270a] === 0x49 && this.firmware[0x9270b] === 0x13) ||
					(this.firmware[0x9270a] === 0x49 && this.firmware[0x9270b] === 0x03))
			) {
				this.firmware.set(
					[
						0x97, 0xf8, 0x49, 0x03, // 0x0307c8e4: ldrb.w r0, [r7, #841]  (paired_count)
						0x06, 0x28,             // 0x0307c8e8: cmp r0, #6
						0x24, 0xbf,             // 0x0307c8ea: itt cs
						0x05, 0x20,             // 0x0307c8ec: movcs r0, #5           (clamp to max valid slot 5)
						0x87, 0xf8, 0x49, 0x03, // 0x0307c8ee: strbcs.w r0, [r7, #841]
						0x06, 0xe0,             // 0x0307c8f2: b.n 0x0307c902         (skip redundant pre-zero loop -> Loop 2)
						0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf,
						0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbf
					],
					0x92708
				);
			}

			// 7v.8 Mod 0 low-battery cutoff debounce (0x030665AE, foff 0x3FD7A): 20 (~2s) -> 60 (~6s)
			if ((this.firmware[0x3fd7a] === 0x14 || this.firmware[0x3fd7a] === 0x3c) && this.firmware[0x3fd7b] === 0x28) {
				this.firmware[0x3fd7a] = 0x3c; // cmp r0, #60
			}
		}

		// 8. Restrict Languages to Only English (lang=2) and Japanese (lang=3)
		this.restrictToEnglishAndJapanese();
	}

	/**
	 * Remove all languages except English (index 2) and Japanese (index 3):
	 * - SysConfig Default Table (0x000D68): DefaultLanguage = 2, lang_enabled[2..3] = 1, all other 19 = 0
	 * - Overlay 1 (V3.9.0 0x057102 / V4.0.0 0x0576EA): MOVS R2, #21 (15 22) -> MOV R2, R6 (32 46) so gLangTotalNum = 2
	 * - Overlay 0 (V3.9.0 0x02D872 / V4.0.0 0x02D886): LDRB R1, [R1, #3] (C9 78) -> MOVS R1, #3 (03 21) for Japanese Yen sign
	 * - Partition 4 (StrTbl): Update [349] and [426] menu headers to 2 children ([352, 353] / [429, 430])
	 *   and overwrite the 19 disabled language tables with English (lang 2).
	 */
	restrictToEnglishAndJapanese(): void {
		const view = new DataView(this.firmware.buffer, this.firmware.byteOffset, this.firmware.byteLength);
		const is400 = this.isV400();

		// 6a. SysConfig Default Table @ 0x000D68
		if (this.firmware.length > 0x000ebc && view.getUint32(0x000db4, true) === 453 && view.getUint32(0x000db8, true) === 21) {
			view.setUint32(0x000d74, 2, true); // DefaultLanguage = 2 (English)
			for (let lang = 0; lang < 21; lang++) {
				const enabled = lang === 2 || lang === 3 ? 1 : 0;
				view.setUint32(0x000dbc + lang * 4, enabled, true);
			}
		}

		// 6b. Overlay 1: store dynamic enabled language count (R6 = 2) into gLangTotalNum
		const mod1LangOff = is400 ? 0x0576ea : 0x057102;
		if (
			this.firmware.length > mod1LangOff + 4 &&
			((this.firmware[mod1LangOff] === 0x15 && this.firmware[mod1LangOff + 1] === 0x22) ||
				(this.firmware[mod1LangOff] === 0x32 && this.firmware[mod1LangOff + 1] === 0x46))
		) {
			this.firmware[mod1LangOff] = 0x32; // mov r2, r6
			this.firmware[mod1LangOff + 1] = 0x46;
		}

		// 6c. Overlay 0: Japanese Yen sign check (gSysLanguage == 3 directly)
		const mod0YenOff = is400 ? 0x02d886 : 0x02d872;
		if (
			this.firmware.length > mod0YenOff + 4 &&
			((this.firmware[mod0YenOff] === 0xc9 && this.firmware[mod0YenOff + 1] === 0x78) ||
				(this.firmware[mod0YenOff] === 0x03 && this.firmware[mod0YenOff + 1] === 0x21))
		) {
			this.firmware[mod0YenOff] = 0x03; // movs r1, #3
			this.firmware[mod0YenOff + 1] = 0x21;
		}

		// 6e. Overlay 32 FactoryReset / First-Time Setup Language Fix (V4.0.0 0x9C444 / V3.9.0 0x99648):
		//     Stock FactoryReset writes DefaultLanguage (2) directly into gCurLangIdx (0x0301C6B8 / 0x0301D740)
		//     without updating gSysLanguage (+3). In 2-language mode (gLangMap = [2, 3], gLangTotalNum = 2),
		//     gCurLangIdx = 2 is out-of-bounds, causing First-Time Setup to land on ghost row #2 and call
		//     SetLanguage(2) -> gLangMap[2] = 0 (Simplified Chinese)!
		//     Fix: store gCurLangIdx = 0 (English), gSysLanguage = 2, gSysConfig.Language = 2 in-place (leaving bl Backlight_SetLevel unmoved).
		const mod32ResetOff = is400 ? 0x09c444 : 0x099648;
		if (
			this.firmware.length > mod32ResetOff + 32 &&
			((this.firmware[mod32ResetOff] === 0x03 && this.firmware[mod32ResetOff + 1] === 0x98 && this.firmware[mod32ResetOff + 2] === 0x08 && this.firmware[mod32ResetOff + 3] === 0x70) ||
				(this.firmware[mod32ResetOff] === 0x00 && this.firmware[mod32ResetOff + 1] === 0x26 && this.firmware[mod32ResetOff + 2] === 0x0e && this.firmware[mod32ResetOff + 3] === 0x70))
		) {
			this.firmware.set(
				[
					0x00, 0x26, // movs r6, #0 (hoisted from +0x1c; callee-saved across bl Backlight_SetLevel)
					0x0e, 0x70, // strb r6, [r1, #0]  (gCurLangIdx = 0 -> English)
					0x03, 0x98, // ldr r0, [sp, #12]  (DefaultLanguage = 2)
					0xc8, 0x70, // strb r0, [r1, #3]  (gSysLanguage = 2 -> English)
					0x28, 0x74, // strb r0, [r5, #16] (gSysConfig.Language = 2)
					0x04, 0x98, // ldr r0, [sp, #16]
					0xa8, 0x74, // strb r0, [r5, #18]
					0x05, 0x98, // ldr r0, [sp, #20]
					0xa8, 0x75, // strb r0, [r5, #22]
					0x06, 0x98, // ldr r0, [sp, #24]  (Backlight level 3, already u8)
					0xe8, 0x75  // strb r0, [r5, #23]
				],
				mod32ResetOff
			);
			this.firmware.set([0x6c, 0x46], mod32ResetOff + 0x1c); // mov r4, sp (moved from +0x10; unused until +0x3a)
		}

		// 6f. Overlay 32 SetLanguage(r0) Bounds Guard (V4.0.0 0x9C208 / V3.9.0 0x9940C, 22 bytes):
		//     Clamp r0 > 1 -> 0 (English) and map directly r1 = r0 + 2 (0 -> 2 English, 1 -> 3 Japanese),
		//     making it impossible for any out-of-range index to ever set gSysConfig.Language = 0 (Chinese).
		const mod32SetLangOff = is400 ? 0x09c208 : 0x09940c;
		const cfgPoolImm = is400 ? 0xfc : 0xfd;
		const idxPoolImm = is400 ? 0xfd : 0xfe;
		if (
			this.firmware.length > mod32SetLangOff + 22 &&
			((this.firmware[mod32SetLangOff + 4] === 0x00 && this.firmware[mod32SetLangOff + 5] === 0x22 && this.firmware[mod32SetLangOff + 6] === 0x09 && this.firmware[mod32SetLangOff + 7] === 0x5c) ||
				(this.firmware[mod32SetLangOff] === 0x01 && this.firmware[mod32SetLangOff + 1] === 0x28 && this.firmware[mod32SetLangOff + 2] === 0x88 && this.firmware[mod32SetLangOff + 3] === 0xbf))
		) {
			this.firmware.set(
				[
					0x01, 0x28,       // cmp r0, #1
					0x88, 0xbf,       // it hi
					0x00, 0x20,       // movhi r0, #0 (clamp OOB -> English)
					0x81, 0x1c,       // adds r1, r0, #2 (0 -> 2 English, 1 -> 3 Japanese)
					cfgPoolImm, 0x4b, // ldr r3, [pc, #...] (= &gSysConfig)
					0x19, 0x74,       // strb r1, [r3, #16] (gSysConfig.Language = r1)
					idxPoolImm, 0x4b, // ldr r3, [pc, #...] (= &gCurLangIdx)
					0xd9, 0x70,       // strb r1, [r3, #3]  (gSysLanguage = r1)
					0x18, 0x70,       // strb r0, [r3, #0]  (gCurLangIdx = r0)
					0x00, 0x20,       // movs r0, #0
					0x70, 0x47        // bx lr
				],
				mod32SetLangOff
			);
		}

		// 6d. Update StrTbl menu headers [349..353] & [426..430] in English (2) and Japanese (3), then mirror English to disabled slots
		const count = this.getLanguageCount();
		if (count === 21) {
			for (const lang of [2, 3]) {
				const base = this.getLanguageTableOffset(lang);

				// Helper to write a 29-uint16 menu header
				const updateMenuParent = (parentId: number, firstChild: number, secondChild: number) => {
					const recOff = base + parentId * STRING_RECORD_STRIDE;
					view.setUint16(recOff + 3 * 2, firstChild, true); // first_child_id
					view.setUint16(recOff + 7 * 2, 2, true); // num_children = 2
					view.setUint16(recOff + 8 * 2, firstChild, true); // child_ids[0]
					view.setUint16(recOff + 9 * 2, secondChild, true); // child_ids[1]
					for (let k = 10; k < 29; k++) {
						view.setUint16(recOff + k * 2, 0xffff, true);
					}
					// Update firstChild (English, child_index = 0)
					const c0Off = base + firstChild * STRING_RECORD_STRIDE;
					view.setUint16(c0Off + 2 * 2, 0, true); // child_index = 0
					view.setUint16(c0Off + 4 * 2, 0xffff, true); // prev_sibling_id = none
					view.setUint16(c0Off + 5 * 2, secondChild, true); // next_sibling_id = Japanese
					// Update secondChild (Japanese, child_index = 1)
					const c1Off = base + secondChild * STRING_RECORD_STRIDE;
					view.setUint16(c1Off + 2 * 2, 1, true); // child_index = 1
					view.setUint16(c1Off + 4 * 2, firstChild, true); // prev_sibling_id = English
					view.setUint16(c1Off + 5 * 2, 0xffff, true); // next_sibling_id = none
				};

				updateMenuParent(349, 352, 353);
				updateMenuParent(426, 429, 430);
			}

			// Overwrite the 19 removed language tables (0, 1, 4..20) with English (lang 2)
			const engBase = this.getLanguageTableOffset(2);
			const tableBytes = RECORDS_PER_LANGUAGE * STRING_RECORD_STRIDE;
			const engTable = this.firmware.slice(engBase, engBase + tableBytes);
			for (let lang = 0; lang < 21; lang++) {
				if (lang !== 2 && lang !== 3) {
					const dstBase = this.getLanguageTableOffset(lang);
					this.firmware.set(engTable, dstBase);
				}
			}
		}
	}

	getFirmwareData(): Uint8Array {
		updateFirmwareCrc32(this.firmware);
		return this.firmware;
	}
}



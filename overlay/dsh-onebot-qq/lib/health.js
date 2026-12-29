/**
 * Healthcheck and export: only bounded counters, fixed enum labels, artifact
 * sizes and an explicit configuration projection are shareable. Raw logs
 * and fault details stay local. The original dependency-free ZIP writer is
 * reused; account identifiers and endpoint/path/credential data are omitted.
 *
 * MIT attribution: the "health snapshot + redacted diagnostics bundle"
 * concept is aligned with dsh-qq-onebot-bridge (MIT License, Copyright (c)
 * 2026 dsh-qq-onebot-bridge contributors, v0.4.0 硬约束④可体检/⑤可导出);
 * the zip packer, the secret scrubbing and the report layout are original to
 * this plugin. The full borrowed-item list lives in DEVLOG.md (2026-10-04).
 * @module dsh-onebot/health
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { redactIdentityConfig } from './xiaoman-qq-authority.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ACTION_AUDIT_FILE } from './outbound.js';
import { INBOX_FILE, inboxRotatedFile } from './record.js';
import { TRACE_FILE, traceRotatedFile } from './trace.js';
/** How many recent ok:false events the report lists. */
export const HEALTH_RECENT_FAILURES = 5;
/** Compatibility entrypoint: use the same positive projection as export. */
export function redactSnapshot(config) {
    return redactIdentityConfig(config);
}
/** The secret scrub applied to every packed text artifact. */
export function scrubSecrets(text, secrets) {
    let out = text;
    for (const secret of secrets) {
        if (secret !== '')
            out = out.split(secret).join('[REDACTED]');
    }
    // Generic credential-line patterns (best effort, belt-and-braces): JSON
    // form ("accessToken":"…"), header/query form and Bearer tokens.
    out = out.replace(/(access[_-]?token|authorization|bearer|api[-_]?key)(["'\s:=]+)[^\s"',}\]]+/gi, (_m, name, sep) => name + sep + '[REDACTED]');
    return out;
}
/** One-line-per-artifact file size summary helper (human readable). */
export function formatBytes(size) {
    if (size < 1024)
        return size + 'B';
    if (size < 1024 * 1024)
        return (size / 1024).toFixed(1) + 'KiB';
    return (size / (1024 * 1024)).toFixed(2) + 'MiB';
}
/** All dynamic fields here are typed counters or fixed enum labels.
 * No account IDs, endpoints, path, arbitrary fault detail or message text.
 * The same safe view serves the chat report and the export.
 */
const safeCount = value => Number.isSafeInteger(value) && value >= 0 ? value : '未知';
const safeBool = value => value === true ? '是' : value === false ? '否' : '未知';
export async function healthReport(deps) {
    const mode = ['forward', 'reverse'].includes(deps.transport?.mode) ? deps.transport.mode : '未知';
    const lines = [
        '▍dsh-onebot 体检（安全摘要）',
        '连接：' + safeBool(deps.connection?.connected) + '（mode=' + mode + '）',
        '重试/自愈：reverse 接管重试 ' + safeCount(deps.retryState?.reverseRetryAttempts) + ' 次 · forward 重连 ' + safeCount(deps.retryState?.reconnectAttempts) + ' 次 · 自愈中 ' + safeBool(deps.retryState?.selfHealing),
        '去重窗口：' + safeCount(deps.dedup?.entries) + ' 条在窗（dedupWindowSeconds=' + safeCount(deps.dedup?.windowSeconds) + '）',
        '写闸门：本分钟 ' + safeCount(deps.writeGate?.minuteUsed) + '/' + safeCount(deps.writeGate?.minuteLimit) + ' · 今日 ' + safeCount(deps.writeGate?.dayUsed) + '/' + safeCount(deps.writeGate?.dayLimit),
        '录制：' + (deps.recorder?.enabled === true ? '开启（redact=' + safeBool(deps.recorder.redact) + '，已写 ' + safeCount(deps.recorder.written) + ' 行）' : '关闭'),
        '注入：' + (deps.inject?.enabled === true ? '开启（dryRun=' + safeBool(deps.inject.dryRun) + '，已消费 ' + safeCount(deps.inject.consumed) + ' 行、拦截出站 ' + safeCount(deps.inject.intercepted) + ' 次、跳过历史 ' + safeCount(deps.inject.skippedHistory) + ' 条）' : '关闭'),
    ];
    const traceStats = deps.trace?.getStats();
    lines.push(traceStats === undefined
        ? '追踪：关闭'
        : '追踪：开启（written=' + safeCount(traceStats.written) + ' · writeFailures=' + safeCount(traceStats.writeFailures) + ' · dropped=' + safeCount(traceStats.dropped) + ' · suppressed=' + safeCount(traceStats.suppressed) + ' · rotated=' + safeCount(traceStats.rotated) + '）');
    // stat only: never load raw inbox, trace or audit text into the report.
    const files = [];
    for (const [name, rotated] of [[TRACE_FILE, traceRotatedFile], [INBOX_FILE, inboxRotatedFile]]) {
        const size = await fileSize(join(deps.mediaDir, name));
        files.push(name + ' ' + (size === undefined ? '无' : formatBytes(size) + rotatedSuffixInfo(deps.mediaDir, rotated)));
    }
    const auditSize = await fileSize(join(deps.mediaDir, ACTION_AUDIT_FILE));
    files.push(ACTION_AUDIT_FILE + ' ' + (auditSize === undefined ? '无' : formatBytes(auditSize)));
    lines.push('文件：' + files.join(' · '));
    const refs = deps.failureRefs?.();
    lines.push('近期故障参考数：' + (Array.isArray(refs) ? refs.length : '未知'));
    if (typeof deps.triggerRef === 'string' && deps.triggerRef !== '') {
        lines.push('指定参考号是否匹配本地近期记录：' + safeBool(Array.isArray(refs) && refs.some(record => record?.ref === deps.triggerRef)));
    }
    lines.push('原始追踪、审计和入站记录仅保留在本地，不随诊断摘要导出。');
    return lines.join('\n');
}
function rotatedSuffixInfo(dir, rotated) {
    let kept = 0;
    for (let i = 1; i <= 5; i++) {
        if (existsSync(join(dir, rotated(i))))
            kept = i;
        else
            break;
    }
    return kept > 0 ? '（轮转 ' + kept + ' 代）' : '';
}
async function fileSize(file) {
    try {
        return (await stat(file)).size;
    }
    catch {
        return undefined;
    }
}
/** The most recent ok:false trace events (file order, newest last). */
export async function recentFailures(file, count) {
    if (count <= 0 || !existsSync(file))
        return [];
    let text;
    try {
        text = await readFile(file, 'utf8');
    }
    catch {
        return [];
    }
    const out = [];
    for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (trimmed === '')
            continue;
        try {
            const event = JSON.parse(trimmed);
            if (event.ok === false)
                out.push(event);
        }
        catch {
            // bad line: skip
        }
    }
    return out.slice(-count);
}
/** Export only the fixed safe report and a positive config projection.
 * Never copy raw/rotated logs (even if recorder redaction is enabled).
 * Re-project at the archive boundary so direct callers cannot bypass it.
 */
export async function exportDiagnostics(deps) {
    const reportText = await healthReport(deps);
    const snapshot = redactIdentityConfig(deps.configSnapshot);
    const entries = [
        { name: 'health-report.txt', data: Buffer.from(reportText, 'utf8') },
        { name: 'config-snapshot.json', data: Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8') },
    ];
    const zip = buildZip(entries);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    // Caller-supplied reference numbers may themselves contain private data;
    // use a fresh opaque filename instead, and never overwrite an earlier ZIP.
    const archive = join(deps.mediaDir, 'qq-diagnostics-' + stamp + '-' + randomUUID() + '.zip');
    await writeFile(archive, zip, { flag: 'wx', mode: 0o600 });
    return archive;
}
// ── minimal ZIP writer (stored entries, no external dependency) ────────────
/** CRC-32 (IEEE 0xEDB88320, as required by the ZIP APPENDIX format). */
export function crc32(buf) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}
const CRC_TABLE = (() => {
    const table = new Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) !== 0 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
})();
/** Pack entries into a ZIP archive (method=stored, UTF-8 names). */
export function buildZip(entries) {
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, 'utf8');
        const crc = crc32(entry.data);
        const local = Buffer.alloc(30 + name.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4); // version needed
        local.writeUInt16LE(0x0800, 6); // UTF-8 name flag
        local.writeUInt16LE(0, 8); // method: stored
        local.writeUInt16LE(dosTime, 10);
        local.writeUInt16LE(dosDate, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(entry.data.length, 18);
        local.writeUInt32LE(entry.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        name.copy(local, 30);
        locals.push(local, entry.data);
        const central = Buffer.alloc(46 + name.length);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4); // version made by
        central.writeUInt16LE(20, 6); // version needed
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(dosTime, 12);
        central.writeUInt16LE(dosDate, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(entry.data.length, 20);
        central.writeUInt32LE(entry.data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30); // extra len
        central.writeUInt16LE(0, 32); // comment len
        central.writeUInt16LE(0, 34); // disk number
        central.writeUInt16LE(0, 36); // internal attrs
        central.writeUInt32LE(0, 38); // external attrs
        central.writeUInt32LE(offset, 42);
        name.copy(central, 46);
        centrals.push(central);
        offset += local.length + entry.data.length;
    }
    const centralSize = centrals.reduce((sum, buf) => sum + buf.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...locals, ...centrals, eocd]);
}

/**
 * 群聊表情包（本机补丁 2026-12-28）。
 *
 * 群成员档位（permissions.memberTools=none）下模型不能调用 qq_send_image；
 * 这里给群聊一个受控的表情包出口：
 * - 读取主人维护的 QQ 表情包库 catalog.json（默认 <workspacePath>/stickers/catalog.json：
 *   每张表情有 id、文件、描述、tags、whenToUse）；
 * - 在群聊消息后附一段紧凑的「表情包库·可选」提示（只列 id + 标签 + 描述）；
 * - 模型真觉得贴合时在回复里写 [[表情:ID]]（也兼容全角冒号）；出站层把标记
 *   剥掉，按 id 查可信图库、把图片以 base64 发给 OneBot；不在图库里的 id 一律
 *   丢弃，不认模型自己编的路径/URL；
 * - 只有群聊启用；不是每条都要发表情包，没标记就纯文字。
 *
 * 本模块只做解析与目录加载，不直接发消息。
 * @module dsh-onebot/group-sticker
 */
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve } from 'node:path';

export const GROUP_STICKER_DEFAULTS = { enabled: true, maxPerReply: 1, maxPrompt: 8, maxBytes: 8 * 1024 * 1024 };
const STICKER_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const STICKER_MARKER_RE = /\[\[表情[:：]\s*([A-Za-z0-9_-]{1,40})\s*\]\]/g;
const STICKER_EXTS = /^\.(?:jpe?g|png|gif|webp)$/i;

function cleanLine(raw, maxChars) {
    return String(raw ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxChars);
}

/**
 * 剥掉回复里的 [[表情:ID]] 标记。只保留 validIds 里、未超 maxPerReply 的 ID；
 * 其他（未知/编造的）标记同样从文字中剥掉但不发图。标记不能伪装成正文外发。
 * @returns {{ text: string, ids: string[] }}
 */
export function parseStickerMarkers(text, validIds = [], maxPerReply = 1) {
    const source = String(text ?? '');
    const valid = new Set((Array.isArray(validIds) ? validIds : []).map(String));
    const limit = Math.max(0, Math.floor(Number(maxPerReply) || 0));
    const ids = [];
    const cleaned = source.replace(STICKER_MARKER_RE, (_whole, id) => {
        if (valid.has(id) && ids.length < limit && !ids.includes(id))
            ids.push(id);
        return '';
    });
    return {
        text: cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
        ids,
    };
}

/**
 * QQ 表情包库加载器：按 catalog.json 的 mtime 缓存；只接受 catalog 目录或其
 * 上级工作区内、存在且大小/扩展名合规的图片。每次 load 都 stat 目录文件，
 * catalog 被主人更新后下一条消息即可见（无需重启）。
 */
export class GroupStickerCatalog {
    constructor({ file = '', log = () => {} } = {}) {
        this.file = file;
        this.log = log;
        this.cache = null;
    }

    load() {
        if (this.file === '')
            return [];
        let st;
        try {
            st = statSync(this.file);
        }
        catch {
            return [];
        }
        if (!st.isFile())
            return [];
        if (this.cache !== null && this.cache.mtimeMs === st.mtimeMs && this.cache.size === st.size)
            return this.cache.items;
        let items = [];
        try {
            const raw = JSON.parse(readFileSync(this.file, 'utf8'));
            const list = Array.isArray(raw?.stickers) ? raw.stickers : [];
            const root = dirname(this.file);
            const workspaceRoot = dirname(root);
            const bases = [root, workspaceRoot];
            const inside = candidate => bases.some(base => {
                const rel = relative(base, candidate);
                return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
            });
            const seen = new Set();
            for (const entry of list) {
                const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
                const rel = typeof entry?.file === 'string' ? entry.file.trim() : '';
                if (!STICKER_ID_RE.test(id) || seen.has(id) || rel === '')
                    continue;
                const candidates = [resolve(workspaceRoot, rel), resolve(root, rel), resolve(root, basename(rel))];
                let filePath;
                for (const candidate of candidates) {
                    if (!inside(candidate))
                        continue;
                    try {
                        // 不接受文件本身为符号链接；statSync 会跟随链接，单靠词法路径
                        // 边界检查无法阻止图库内的链接指向图库外。
                        const ls = lstatSync(candidate);
                        if (ls.isSymbolicLink() || !ls.isFile())
                            continue;
                        const cs = statSync(candidate);
                        if (cs.size <= 0 || cs.size > GROUP_STICKER_DEFAULTS.maxBytes || !STICKER_EXTS.test(extname(candidate)))
                            continue;
                        const realCandidate = realpathSync(candidate);
                        // 同时校验解析后的真实目标，覆盖父目录本身是符号链接的情况。
                        const realInside = bases.some(base => {
                            try {
                                const realBase = realpathSync(base);
                                const rel = relative(realBase, realCandidate);
                                return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
                            }
                            catch { return false; }
                        });
                        if (!realInside)
                            continue;
                        filePath = candidate;
                        break;
                    }
                    catch { /* try next candidate */ }
                }
                if (filePath === undefined) {
                    this.log('debug', '表情包文件缺失或不在图库目录内，已跳过: ' + id);
                    continue;
                }
                seen.add(id);
                const tags = Array.isArray(entry.tags) ? entry.tags.map(t => cleanLine(t, 24)).filter(Boolean).slice(0, 8) : [];
                const whenToUse = Array.isArray(entry.whenToUse) ? entry.whenToUse.map(t => cleanLine(t, 24)).filter(Boolean).slice(0, 8) : [];
                items.push({
                    id,
                    filePath,
                    description: cleanLine(entry.description, 120),
                    tags,
                    whenToUse,
                });
            }
        }
        catch (error) {
            this.log('debug', '读取表情包 catalog 失败: ' + String(error?.message ?? error).slice(0, 120));
            items = [];
        }
        this.cache = { mtimeMs: st.mtimeMs, size: st.size, items };
        return items;
    }
}

/**
 * 给模型看的表情包库提示（框架生成，放在消息之后）。没有可用表情返回空串。
 */
export function buildStickerHint(items, { max = GROUP_STICKER_DEFAULTS.maxPrompt } = {}) {
    const list = (Array.isArray(items) ? items : []).slice(0, Math.max(1, Math.floor(Number(max) || GROUP_STICKER_DEFAULTS.maxPrompt)));
    if (list.length === 0)
        return '';
    const parts = list.map(s => {
        const tags = [...new Set([...s.whenToUse, ...s.tags])].slice(0, 8).join('/');
        return s.id + '（' + tags + (s.description !== '' ? '：' + s.description : '') + '）';
    });
    return '[表情包库·可选] 只有真的贴合当下气氛时才用表情包：在回复最后单独一行写 [[表情:ID]]（一次最多一张，只能用下面列出的 ID；不合适就只用文字，不为配图改台词，别在回复里解释表情包或提这个标记）。插件会把标记换成图片发给群友。可选：' + parts.join('；');
}

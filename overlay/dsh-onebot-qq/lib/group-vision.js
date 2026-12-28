/**
 * 群聊图片识别桥（本机补丁 2026-12-28）：把 OneBot 已下载/缩小的本地图片
 * 读成 base64，经同进程 QQ 通道调用 Life 的视觉能力（Life 宿主视觉模型，
 * 受 Life incomingImageRecognitionEnabled 开关约束），拿回客观画面描述。
 * 不在这里直接调模型，不猜画面；失败/超限返回 ok:false 由上层注记「不能猜测」。
 * @module dsh-onebot/group-vision
 */
import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { readQQChannel } from '../../../../../shared/qq-bridge-channel.mjs';

/** 允许送视觉模型的图片类型（按文件扩展名判定 MIME）。 */
export const VISION_IMAGE_MIME = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};
export const VISION_MAX_IMAGE_BYTES = 6 * 1024 * 1024;

export function visionMimeForPath(path) {
    return VISION_IMAGE_MIME[extname(String(path ?? '')).toLowerCase()] ?? '';
}

/**
 * 调 Life 识别一张本地图片。
 * @param {{ chatId: string, path: string, isSticker?: boolean, maxBytes?: number }} input
 * @returns {Promise<{ok: boolean, description?: string, reason?: string}>}
 */
export async function describeLocalImageViaLife({ chatId, path, isSticker = false, maxBytes = VISION_MAX_IMAGE_BYTES } = {}) {
    const mimeType = visionMimeForPath(path);
    if (mimeType === '')
        return { ok: false, reason: 'unsupported-image-type' };
    let info;
    try {
        info = await stat(path);
    }
    catch {
        return { ok: false, reason: 'file-missing' };
    }
    if (!info.isFile() || info.size <= 0 || info.size > maxBytes)
        return { ok: false, reason: 'image-size' };
    try {
        const channel = readQQChannel();
        if (!channel || typeof channel.describeQqImage !== 'function')
            return { ok: false, reason: 'life-vision-unavailable' };
        const data = await readFile(path);
        const result = await channel.describeQqImage({
            chatId,
            mimeType,
            dataBase64: data.toString('base64'),
            isSticker: isSticker === true,
        });
        if (result?.ok === true && typeof result.description === 'string' && result.description.trim() !== '')
            return { ok: true, description: result.description.trim().slice(0, 160) };
        return { ok: false, reason: typeof result?.reason === 'string' ? result.reason : 'unrecognized' };
    }
    catch (error) {
        return { ok: false, reason: 'vision-call-failed', error: String(error?.message ?? error).slice(0, 120) };
    }
}

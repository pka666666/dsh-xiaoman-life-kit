/**
 * 提示词与记忆文件路径的 `~/` 展开（唯一实现）。
 *
 * 从 prompt-setup.js 抽出的独立职责：prompt.js 读取记忆文件、prompt-setup.js
 * 读取附加提示词文件都需要把开头的 `~/`（或裸 `~`）展开为用户主目录。
 * 两者都需要该能力，但不应彼此导入形成循环依赖，因此集中在本模块；
 * prompt-setup.js 继续 re-export expandHome 以保留原有导出接口。
 * @module dsh-onebot/prompt-paths
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
/** Expand a leading `~/` (or a bare `~`) to the user's home directory. */
export function expandHome(file) {
    if (file === '~')
        return homedir();
    if (file.startsWith('~/'))
        return join(homedir(), file.slice(2));
    return file;
}

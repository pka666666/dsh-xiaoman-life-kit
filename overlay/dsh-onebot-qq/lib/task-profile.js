/**
 * Conservative, no-extra-model-call routing for explicit QQ background tasks.
 * Only obvious bounded one-step requests enter quick mode; uncertainty falls back.
 */
const QUICK_ACTION = /(?:查(?:一?下)?|查询|查看|检查|计算|换算|列出|读取|统计|打开)(?:一下|下)?/;
const MULTI_STEP = /(?:然后|并|以及|同时|之后|最后|接着|随后|依次|分别|逐项|批量|多步|先.{0,20}再|浏览器|网页|网站|下载|上传|发送|邮件|消息|QQ|B站)/i;
const COMPLEX_SCOPE = /(?:全面|深入|详细|研究|调研|分析|比较|评估|审查|审计|排查|设计|规划|实现|修复|重构|迁移|部署|发布|安装|卸载|删除|清空|覆盖|修改|编辑|写入|创建|生成|备份|恢复|权限|管理员|账号|密码|密钥|数据库|代码|仓库|项目|配置|注册表|转账|付款|购买|法律|医疗|投资|财务|隐私|安全)/;

export function classifyTaskComplexity(prompt) {
    const value = String(prompt ?? '').trim();
    if (value.length <= 100 && !/[\n\r;；。！？!?]/.test(value) &&
        QUICK_ACTION.test(value) && !MULTI_STEP.test(value) && !COMPLEX_SCOPE.test(value)) return 'quick';
    if (value.length <= 260 && !COMPLEX_SCOPE.test(value)) return 'standard';
    return 'complex';
}

export function buildTaskExecutionPrompt(prompt, mode = 'standard') {
    const common = '保持小满与 QQ 主会话一致的身份和基本表达习惯；当前是任务执行场景，不要把执行过程演成角色扮演，也不要寒暄或输出过程旁白。不要等待用户补充：信息不足时优先采用低风险、合理的假设并在结果中说明；若不确定性涉及不可逆操作、权限或外部影响，停止该操作并说明阻塞点。按要求使用必要工具，完成后只给适合发回 QQ 的结果；不得假装完成未执行的操作。';
    const guidance = mode === 'quick'
        ? '这是一个边界清楚的单步任务：直接执行最少必要操作，不做长计划、不主动委派、不扩展探索。若实际执行中发现任务不再简单、目标不明确或涉及风险/权限问题，立即退出快速模式，按实际复杂度谨慎处理。'
        : mode === 'complex'
            ? '这是一个复杂任务：先形成简短步骤，分阶段执行；对关键修改或外部影响进行验证，遇到不确定性明确说明，不要为了速度跳过安全检查。'
            : '这是一个普通任务：只规划完成目标所需的步骤，执行后核对关键结果，不要扩展用户没有要求的工作。';
    return common + '\n' + guidance + '\n\n任务内容：\n' + String(prompt ?? '').trim();
}

export async function resolveTaskAgentPreset(presets, { taskPreset, chatPreset } = {}) {
    const explicitTaskPreset = typeof taskPreset === 'string' ? taskPreset.trim() : '';
    const configuredChatPreset = typeof chatPreset === 'string' ? chatPreset.trim() : '';
    if (presets === undefined || presets === null) {
        if (explicitTaskPreset !== '') throw new Error('已配置后台任务专用预设，但 DSH agentPresets 服务不可用');
        return undefined;
    }
    const wanted = explicitTaskPreset || configuredChatPreset || presets.defaultId;
    const resolved = await presets.resolve(wanted);
    if (resolved?.broken) throw new Error('后台任务预设不可用：' + resolved.broken);
    if (typeof resolved?.id !== 'string' || resolved.id === '') throw new Error('后台任务预设解析结果无效');
    return resolved.id;
}


/**
 * Model-free evaluator for a deliberately narrow subset of explicit quick tasks.
 * Returns null for anything outside pure arithmetic; callers must fall back to Agent.
 */
export function evaluateQuickTask(prompt) {
    const match = /^\\s*(?:计算|算一下|算)\\s*([\\d.()+\\-*/%\\s]{1,96})\\s*[。！？!?]?\\s*$/.exec(String(prompt ?? ''));
    if (!match) return null;
    const source = match[1].trim();
    if (!source || !/\\d/.test(source)) return null;
    const tokens = [];
    const re = /\\s*(\\d+(?:\\.\\d+)?|[()+\\-*/%])/gy;
    let offset = 0;
    while (offset < source.length) {
        re.lastIndex = offset;
        const token = re.exec(source);
        if (!token || token[0].length === 0) return null;
        tokens.push(token[1]);
        offset = re.lastIndex;
        if (tokens.length > 64) return null;
    }
    let index = 0;
    const peek = () => tokens[index];
    const take = () => tokens[index++];
    const primary = () => {
        if (peek() === '(') {
            take();
            const value = expression();
            if (take() !== ')') throw new Error('括号不匹配');
            return value;
        }
        const token = take();
        if (token === undefined || !/^\\d+(?:\\.\\d+)?$/.test(token)) throw new Error('数字格式无效');
        const value = Number(token);
        if (!Number.isFinite(value)) throw new Error('数值超出范围');
        return value;
    };
    const unary = () => {
        if (peek() === '+') { take(); return unary(); }
        if (peek() === '-') { take(); return -unary(); }
        return primary();
    };
    const term = () => {
        let value = unary();
        while (['*', '/', '%'].includes(peek())) {
            const op = take(), right = unary();
            if ((op === '/' || op === '%') && right === 0) throw new Error('除数不能为零');
            value = op === '*' ? value * right : op === '/' ? value / right : value % right;
            if (!Number.isFinite(value)) throw new Error('计算结果超出范围');
        }
        return value;
    };
    const expression = () => {
        let value = term();
        while (peek() === '+' || peek() === '-') {
            const op = take(), right = term();
            value = op === '+' ? value + right : value - right;
            if (!Number.isFinite(value)) throw new Error('计算结果超出范围');
        }
        return value;
    };
    try {
        const result = expression();
        if (index !== tokens.length) return null;
        const normalized = Number(result.toPrecision(12));
        return '计算结果：' + String(Object.is(normalized, -0) ? 0 : normalized);
    } catch {
        return null;
    }
}

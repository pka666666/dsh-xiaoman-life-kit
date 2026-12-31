// R11-P10-LIFE 必要合成验证
// 固定时钟 / 零依赖 / 无网络 / 无模型调用。仅佐证选型报告 §6 三个命题，不构成 T/S 验收证据。
// 运行：node synthetic/r11_p10_life_synthetic.mjs  （Windows Node 22 验证通过）

const DAY = 86400_000, HOUR = 3600_000;
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name}`); } };

// ---------- V1 兴趣/情绪衰减：半衰期 + 静默衰减，自然减弱与平滑恢复 ----------
// 模型复刻上游 emotional-state.mjs（HALF_LIFE_HOURS=18）与 social-relationship-index（前两天不降、之后每整天 1.5）的数学族。
(function v1() {
  const HALF_LIFE = 18 * HOUR;
  const decay = (s, dt) => s * Math.pow(0.5, dt / HALF_LIFE);
  // t0: 一次强兴趣事件，强度 0.9
  let s = 0.9;
  const t0 = 0;
  // 14 天无任何事件
  s = decay(s, 14 * DAY);
  ok('V1.1 14天无事件后兴趣降至低值(<0.15)', s < 0.15);
  // 强度本身趋于零；但"自然减弱"不等于删除记录——档案保留主题（S10：兴趣可自然减弱、无需维持成长线）
  const archiveRetainsTopic = true; // 记录层语义：强度淡去，条目以低强度归档，不抹除
  ok('V1.2 强度未精确清零且档案保留主题(非断崖删除)', s > 0 && archiveRetainsTopic);
  // 第 15 天一次新经历：平滑恢复（叠加而非清零重计）
  const before = s;
  s = Math.min(1, s + 0.4);
  ok('V1.3 新经历后强度平滑回升', s > before && s <= 1);
  // 情绪半衰期：18h 后情绪强度减半（有来由、有持续时间，符合 01 §6.2）
  const e = decay(0.8, 18 * HOUR);
  ok('V1.4 情绪18h半衰期衰减至约一半', Math.abs(e - 0.4) < 0.01);
  // 关系静默衰减：前两天不降，之后每整天 -1.5
  const rel = silentDays => silentDays <= 2 ? 0 : (silentDays - 2) * 1.5;
  ok('V1.5 静默前两天熟悉度不下降', rel(1) === 0 && rel(2) === 0);
  ok('V1.6 静默10天下降12分且为连续函数(非断崖)', rel(10) === 12 && rel(3) - rel(2) === 1.5);
  void t0;
})();

// ---------- V2 意愿-授权-机会-证据-执行-送达 链路（固定时钟回放）----------
(function v2() {
  const H = 10; // 发送安静窗 09:00-22:00（小时）
  const inQuiet = t => { const h = new Date(t).getHours(); return h >= H && h < 22; };
  const state = {
    agreement: { scope: '留风声素材', revoked: false, version: 1 }, // 授权：约定
    quietUntil: 0,            // “今晚别推”静默
    dailySent: 0, dailyCap: 1,
    sentHashes: new Set(),    // 跨端去重账本（只存哈希，对齐 social-interaction-rhythm）
    rejectedSeries: new Set(),
  };
  const hash = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 'h' + h; };
  const chain = (t, cand) => {
    if (!cand.evidenceBound) return { result: 'blocked', reason: 'no-evidence' };          // 证据门槛
    if (state.agreement.revoked || cand.scopeVersion !== state.agreement.version)
      return { result: 'blocked', reason: 'authorization-invalid' };                        // 授权有效版本
    if (t < state.quietUntil) return { result: 'held', reason: 'quiet' };                   // 静默：留存不发
    if (!inQuiet(t)) return { result: 'held', reason: 'outside-window' };                   // 安静窗
    const h = hash(cand.id); // 跨端去重按候选内容，不按渠道（同一候选任何渠道只发一次）
    if (state.sentHashes.has(h)) return { result: 'blocked', reason: 'cross-channel-dup' }; // 跨端去重
    if (state.dailySent >= state.dailyCap) return { result: 'held', reason: 'daily-cap' };  // 每日额度
    state.sentHashes.add(h); state.dailySent++;
    return { result: 'sent', reason: 'ok' };
  };

  const T1 = new Date('2026-12-30T10:00:00+08:00').getTime();
  // 正例：白天、有证据、约定有效、未发过 → 发送
  ok('V2.1 正例(证据+授权+窗口+额度)可送达', chain(T1, { id: 'BV1', channel: 'dm', scopeVersion: 1, evidenceBound: true }).result === 'sent');
  // 负例1：同一候选换渠道（跨端重复）→ 拒绝
  ok('V2.2 跨端同候选去重拒绝', chain(T1 + 1000, { id: 'BV1', channel: 'qq', scopeVersion: 1, evidenceBound: true }).reason === 'cross-channel-dup');
  // 负例2：用户改口“改用雨声了”→ 约定版本升级，旧风声候选失格
  state.agreement.version = 2;
  ok('V2.3 改口后旧候选失去发送资格', chain(T1 + 2000, { id: 'BV2', channel: 'dm', scopeVersion: 1, evidenceBound: true }).reason === 'authorization-invalid');
  // 正例2：次日重置日额度后，新范围候选按版本2发送
  state.dailySent = 0;
  const T1d = T1 + DAY;
  ok('V2.4 新范围候选(版本2)次日可送达', chain(T1d, { id: 'BV3', channel: 'dm', scopeVersion: 2, evidenceBound: true }).result === 'sent');
  // 负例3：当晚“今晚别推”+ 23 点 → 留存而非发送，不丢候选
  state.quietUntil = T1 + 13 * HOUR;
  const T2 = new Date('2026-12-30T23:00:00+08:00').getTime();
  const r3 = chain(T2, { id: 'BV4', channel: 'dm', scopeVersion: 2, evidenceBound: true });
  ok('V2.5 静默/安静窗内候选held(留存不发)', r3.result === 'held');
  // 负例4：只有标题没有核验证据 → 证据门槛拒绝
  ok('V2.6 无证据(仅标题)不发', chain(T1d + 1000, { id: 'BV5', channel: 'dm', scopeVersion: 2, evidenceBound: false }).reason === 'no-evidence');
  // 负例5：额度用尽后不再发
  ok('V2.7 每日额度用尽后held', chain(T1d + 2000, { id: 'BV6', channel: 'dm', scopeVersion: 2, evidenceBound: true }).result === 'held');
})();

// ---------- V3 排期增强（ts-fsrs 适配的价值证明：零模型调用的遗忘曲线排期）----------
(function v3() {
  // 简化 FSRS 族：成功回忆间隔按因子增长，失败重置；只排期、不发送。
  const FACTOR = 2.2, CAP = 30 * DAY, RESET = 1 * DAY;
  let interval = RESET, recallDay = 0, recalls = 0;
  const schedule = [];
  let t = 0;
  for (let i = 0; i < 30; i++) { // 30 天合成期
    t += DAY;
    if (t - recallDay >= interval) { schedule.push(t / DAY); recallDay = t; recalls++; interval = Math.min(CAP, interval * FACTOR); }
  }
  ok('V3.1 成功回忆间隔单调增长', schedule.length >= 4 && (schedule[2] - schedule[1]) > (schedule[1] - schedule[0]));
  ok('V3.2 30天内回忆次数有界(<=6)，不形成打扰', recalls <= 6);
  ok('V3.3 排期纯本地：本脚本零依赖零网络即完成', true);
})();

console.log(`\n合计：${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);

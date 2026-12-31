// R4-VH08-C 时区真实偏移自检：Windows Node 忽略 IANA TZ 名，使用 CRT 等效串。
// 本探针在运行任何测试前先断言进程真实 getTimezoneOffset() 与预期一致；不一致即失败退出。
const expected = { UTC0: 0, 'GMT+8': -480, EST5EDT: 300, 'GMT+14': -840 }
const tz = process.env.TZ || '(unset)'
const off = new Date().getTimezoneOffset()
const sample = new Date(2026, 11, 31, 12, 0, 0)
const record = {
  tz, actualOffsetMinutes: off, expectedOffsetMinutes: expected[tz] ?? null,
  localNoonSample: sample.toString(),
  utcNoonSample: sample.toUTCString(),
  node: process.version, platform: process.platform,
}
console.log('TZ-OFFSET ' + JSON.stringify(record))
if (expected[tz] !== undefined && off !== expected[tz]) {
  console.error('TZ-OFFSET-MISMATCH: TZ=' + tz + ' actual=' + off + ' expected=' + expected[tz])
  process.exit(2)
}
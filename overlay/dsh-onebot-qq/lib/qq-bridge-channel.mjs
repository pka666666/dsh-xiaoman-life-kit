// 兼容垫片（2026-12-28）：跨插件通道的唯一实现在 DSH 共享目录，
// 两个插件的生产代码均直接 import 同一份 shared/qq-bridge-channel.mjs；
// 这里只 re-export，供旧测试/旧导入路径兼容，不再保存实现副本。
export * from '../../../../../shared/qq-bridge-channel.mjs';

# NOTICE / 第三方出处

This repository is an unofficial community experiment. It is not affiliated with or endorsed by:

- DeepSeek / DeepSeek Harness (DSH);
- the authors of `dsh-dafeiyu-life`;
- the authors of `dsh-onebot-qq` / dsh-onebot;
- Tencent QQ, LLBot, NapCat, SnowLuma, or any OneBot implementation.

## Upstream bases used for overlay and patches

| Package | Version | License | Upstream | Files modified by this kit |
| --- | --- | --- | --- | --- |
| `dsh-dafeiyu-life` | 2.8.6 | MIT, Copyright (c) 2026 c1overzz | npm package metadata: `git+https://github.com/minedalang/dsh-dafeiyu-life.git` | `index.js`, 20 existing `lib/*.mjs` files (mostly persona self-reference cleanup plus memory guard / shared persona / QQ bridge hooks), 3 new `lib/*.mjs` modules |
| `dsh-onebot-qq` | 0.12.1 | BSD-3-Clause, Copyright (c) 2026 dsh-external contributors | npm package metadata: `git+https://github.com/mario841859784/dsh-onebot.git` | `lib/bridge.js`, `lib/index.js` |

Full upstream license texts are in `third_party/dsh-dafeiyu-life.LICENSE` and `third_party/dsh-onebot-qq.LICENSE`.

`lib/life-private-policy.mjs` is included unmodified in the life overlay only so the public offline tests can import the guard standalone; it is not claimed as original work and is not included in the upstream diff patch.

The example persona and QQ prompts were written for this project's "小满" fictional character. Replace them with your own if you fork.

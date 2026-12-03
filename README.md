# MyGymDash

个人训练看板：从训记（Xunji）同步训练与身体数据，用 GitHub Pages 发布一个纯静态网站。

- **训练量趋势**：按肌群堆叠的每周训练量、4 周均值、每周次数与时长
- **力量进步**：卧推 / 深蹲 / 硬拉 / 推肩 / 划船 / 引体的估算 1RM 小图、趋势与 PR
- **一致性**：训练日历热力图、每周计划（一二三五六）完成情况、肌群分布人体图
- **有氧**：每周距离 / 时长 / 消耗、平均心率、有氧效率（同心率下的速度）
- **身体**：体重 7 日均值、体脂率、去脂体重与脂肪量、每周变化速率
- 每次训练的详情：热身组、递减组、超级组、未完成组、动作演示图

## 目录

| 路径 | 说明 |
|---|---|
| `site/` | 网站本体（无需构建）。`site/js/adapter.js` 是唯一解析原始接口格式的文件；趋势计算在 `site/js/metrics.js` |
| `site/data/` | 同步任务写入的数据（见 `site/data/README.md`）；`site/data/demo/` 是示例数据，访问 `?demo=1` 查看 |
| `site/assets/` | 动作演示图、图标、人体图（署名见 `site/assets/CREDITS.md`） |
| `.github/workflows/` | `sync`（同步数据）、`pages`（部署网站）、`cleanup`（清理旧运行记录）、`probe`（接口探测） |
| `tests/` | `node --test` 运行的单元测试 |

## 启用 GitHub Pages

1. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
2. 在 **Settings → Secrets and variables → Actions** 添加 `XUNJI_TRAIN_KEY`（必需）和 `XUNJI_BODY_KEY`（可选）。
3. 到 **Actions** 手动运行一次 `sync`；之后会按计划自动同步并部署。

手动同步、按日期范围补数据、修改定时、更换密钥等操作见网站上的“帮助”页（`site/help.html`）。

## 本地预览

```sh
python3 -m http.server -d site 8000   # 打开 http://localhost:8000/ 或 /?demo=1
node --test                           # 运行 metrics.js 的单元测试
```

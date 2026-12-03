# site/data — data contract

`trains.json` and `body.json` in this folder are **written by the sync workflow**
(`.github/workflows/sync.yml`) and committed to `main`. Do not edit them by hand: every
sync overwrites them. Demo/mock data lives in `demo/` and is never touched by the sync.

The site reads them through `site/js/adapter.js`, the only file that knows the raw API shape.

## trains.json

```json
{
  "schema": "mygymdash/1",
  "generated_at": "2026-12-03T16:52:51Z",
  "trains": [ /* raw Xunji train objects, whitelisted fields, sorted by datestr then start */ ]
}
```

Fields kept per level (any may be missing; numbers in sets/metrics are strings, `""` when empty):

| level    | fields |
|----------|--------|
| train    | `localid`, `datestr` (YYYY-MM-DD, Asia/Singapore), `title`, `start`, `end` (ms epoch), `trainColor`, `heartRate {avg,max,min,duration}`, `movements[]` |
| movement | `index`, `name` (Chinese; English for Apple Health imports, e.g. `Walking`), `type`, `exetype` (`"cardio"` for cardio), `difficulty`, `cardio`, `recordPreset`, `restTime`, `metrics`, `sets[]` |
| set      | `index`, `done`, `weight`, `unit`, `reps`, `time` (seconds), `timeLabel`, `selfWeight`, `setType` (`""` = normal), `rpe`, `metrics {distance, calories, workoutTime, avgHeartRate, maxHeartRate, minHeartRate, kcal, pace…}`, `heartRate {avg,max,min,duration}`, `items[] {name, set}` (superset partners), `dropSets[]` |

Empty trains are dropped. Notes are never saved.

## body.json

```json
{
  "schema": "mygymdash/1",
  "generated_at": "…",
  "records": [ { "datestr": "2026-11-30", "type": "weight", "value": 76.4, "unit": "kg" } ]
}
```

`type` is `weight` or `bodyfat`; records are merged and de-duplicated by `datestr` + `type`.

## Optional flags

`"placeholder": true` at the top level marks mock data; the site then shows a 示例数据 badge.
The demo files in `demo/` carry it. Open the site with `?demo=1` to load them.

// exercise-map.js — the single lookup point for movement name -> muscle group + media.
//
// Thin wrapper over site/assets/exercises/lookup.js (window.ExerciseAssets, maintained with the
// asset set). If lookup.js or its map.json is missing, a minimal built-in keyword table keeps the
// muscle-group charts working and the UI shows icon tiles instead of images.

const ASSET_BASE = 'assets/';

/** The site's chart groups. This order is also the fixed chart color order. */
export const MUSCLES = ['胸', '背', '腿', '肩', '二头', '三头', '核心'];

// lookup.js group id -> chart group
const GROUP_TO_MUSCLE = {
  chest: '胸', back: '背', legs: '腿', glutes: '腿', calves: '腿', shoulders: '肩',
  biceps: '二头', forearm: '二头', triceps: '三头', core: '核心', cardio: '有氧', stretch: '其他', other: '其他',
};

const MUSCLE_ICON = { 有氧: 'heartbeat', 其他: 'barbell' };

// Built-in fallback: [regex, chart group, primary muscle ids for the body map]. First match wins.
const BUILTIN = [
  [/walk|run|cycl|bik|swim|ellip|row|hiit|hik|步行|跑|骑|单车|椭圆|划船机|游泳|跳绳|爬楼|爬坡|快走|战绳|tabata|有氧/i, '有氧', []],
  [/弯举|二头/, '二头', ['biceps']],
  [/臂屈伸|绳索下压|三头|碎颅|窄距卧推/, '三头', ['triceps']],
  [/反向飞鸟|俯身.*飞鸟|后束|面拉/, '肩', ['back-deltoids']],
  [/推肩|推举|平举|耸肩/, '肩', ['front-deltoids']],
  [/卧推|推胸|夹胸|俯卧撑|飞鸟/, '胸', ['chest']],
  [/硬拉/, '腿', ['hamstring', 'gluteal', 'lower-back']],
  [/深蹲|腿举|腿屈伸|弓步|保加利亚|蹲/, '腿', ['quadriceps', 'gluteal']],
  [/腿弯举/, '腿', ['hamstring']],
  [/提踵/, '腿', ['calves']],
  [/划船|下拉|下压|引体|背|挺身/, '背', ['upper-back']],
  [/卷腹|平板支撑|腹|举腿|转体|核心/, '核心', ['abs']],
];

let assets = null;
let loadPromise = null;

/** Load lookup.js data once. Never rejects; resolves to true when the asset map is available. */
export function loadExerciseMap() {
  if (!loadPromise) {
    const api = typeof window !== 'undefined' ? window.ExerciseAssets : undefined;
    loadPromise = api && typeof api.load === 'function'
      ? Promise.resolve(api.load(ASSET_BASE))
        .then((a) => { assets = a && typeof a.lookup === 'function' ? a : null; return Boolean(assets); })
        .catch((e) => { console.info('[exercise-map] asset map unavailable:', e.message); return false; })
      : Promise.resolve(false);
  }
  return loadPromise;
}

const cache = new Map();

/**
 * @param {string} name movement name (Chinese, or English for Apple Health imports)
 * @returns {{muscle: string, icon: string, gif: string|null, img: string|null, figure: string|null,
 *            primary: string[], secondary: string[], slug: string|null}}
 */
export function lookupExercise(name) {
  const n = String(name ?? '').trim();
  if (cache.has(n)) return cache.get(n);
  const builtin = BUILTIN.find(([re]) => re.test(n));
  let out;
  let a = null;
  try { a = assets ? assets.lookup(n) : null; } catch { a = null; }
  if (a && a.group && a.group !== 'other') {
    out = {
      muscle: GROUP_TO_MUSCLE[a.group] || '其他',
      icon: a.icon || 'barbell',
      gif: a.gifUrl || null,
      img: a.imgUrl || null,
      figure: a.figureUrl || null,
      primary: a.primary || [],
      secondary: a.secondary || [],
      slug: a.slug || null,
    };
  } else {
    const muscle = builtin ? builtin[1] : '其他';
    out = {
      muscle,
      icon: (a && a.icon) || MUSCLE_ICON[muscle] || 'barbell',
      gif: null, img: null, figure: null,
      primary: builtin ? builtin[2] : [],
      secondary: [],
      slug: null,
    };
  }
  cache.set(n, out);
  return out;
}

# -*- coding: utf-8 -*-
"""Keyword rules that map Xunji (训记) movement names to demo media.

Rules are matched against the name with whitespace removed, top to
bottom; the first whose regex matches the movement
name wins, so more specific patterns must come first. Each rule:
    (regex, slug or None, group, primary muscles, secondary muscles)
`slug` is an Everkinetic exercise name (an animated demo is generated for
it); None means "icon only" (cardio, stretching, or no faithful demo).
Muscle ids are the polygon ids of site/assets/body/*.svg.
"""

GROUPS = {
    # group: (中文标签, tabler icon)
    "chest":     ("胸",   "barbell"),
    "back":      ("背",   "barbell"),
    "shoulders": ("肩",   "barbell"),
    "biceps":    ("二头", "barbell"),
    "triceps":   ("三头", "barbell"),
    "forearm":   ("前臂", "barbell"),
    "legs":      ("腿",   "barbell"),
    "glutes":    ("臀",   "barbell"),
    "calves":    ("小腿", "barbell"),
    "core":      ("核心", "barbell"),
    "cardio":    ("有氧", "heartbeat"),
    "stretch":   ("拉伸", "stretching"),
    "other":     ("其他", "barbell"),
}

# Icon overrides for specific cardio / misc rules (tabler names).
ICON = {
    "run": "run", "walk": "walk", "bike": "bike", "swim": "swimming",
    "rope": "jump-rope", "stairs": "stairs-up", "row": "kayak",
    "yoga": "yoga", "stretch": "stretching", "hike": "mountain",
    "hiit": "flame", "elliptical": "activity", "cardio": "heartbeat",
}

# (regex, slug, group, primary, secondary, icon-override)
RULES = [
    # ---------------- cardio / Apple Health (English, case-insensitive) ----------------
    (r"(?i)walk|步行|健走|散步|徒步|快走|爬坡走|漫步机", None, "cardio", ["quadriceps", "calves"], [], "walk"),
    (r"(?i)run(ning)?\b|跑步|原地跑|跑(?!.*蹲)", None, "cardio", ["quadriceps", "calves"], ["hamstring"], "run"),
    (r"农夫行走|农夫走", None, "forearm", ["forearm", "trapezius"], ["abs"], None),
    (r"(?i)hik", None, "cardio", ["quadriceps", "calves"], ["gluteal"], "hike"),
    (r"(?i)cycl|bik|单车|骑行|骑车", None, "cardio", ["quadriceps"], ["calves"], "bike"),
    (r"(?i)swim|游泳", None, "cardio", ["upper-back", "front-deltoids"], [], "swim"),
    (r"(?i)elliptical|椭圆", None, "cardio", ["quadriceps"], [], "elliptical"),
    (r"(?i)rowing|划船机|划船器", None, "cardio", ["upper-back"], ["quadriceps"], "row"),
    (r"(?i)stair|爬楼|楼梯", None, "cardio", ["quadriceps", "gluteal"], ["calves"], "stairs"),
    (r"(?i)jump ?rope|跳绳", None, "cardio", ["calves"], [], "rope"),
    (r"(?i)ski|滑雪|健身车|手摇|战绳", None, "cardio", [], [], "cardio"),
    (r"(?i)hiit|tabata|interval|间歇|开合跳|波比", None, "cardio", [], [], "hiit"),
    (r"(?i)yoga|pilates|瑜伽|普拉提", None, "stretch", [], [], "yoga"),
    (r"(?i)cool ?down|flexibility|stretch|mobility|拉伸|伸展(?!.*(哑铃|绳索|杠|器械))|放松|泡沫轴|筋膜", None, "stretch", [], [], "stretch"),
    (r"画圈|画圆|环绕|绕圈|灵活性|墙天使|猫式|下犬|天鹅式|蝴蝶式|尺蠖|摸脚踝|触趾|体前屈|跨越|侧压|后压|9090|扩胸开合|甩动|前伸手|旋转$", None, "stretch", [], [], "stretch"),
    (r"(?i)core", None, "core", ["abs"], ["obliques"], None),
    (r"(?i)strength|functional", None, "other", [], [], None),
    (r"(?i)cardio|有氧|dance|boxing|kickbox|拳|elliptical|mixed|other", None, "cardio", [], [], "cardio"),

    # ---------------- chest ----------------
    (r"窄距.*卧推|窄距卧推", "close-grip-barbell-bench-press", "triceps", ["triceps"], ["chest", "front-deltoids"], None),
    (r"上斜.*哑铃.*(卧推|推举|推胸)|上斜哑铃|掌心向内上斜", "dumbbell-incline-bench-press", "chest", ["chest"], ["front-deltoids", "triceps"], None),
    (r"上斜.*(卧推|推胸|胸推)", "incline-bench-press", "chest", ["chest"], ["front-deltoids", "triceps"], None),
    (r"下斜.*哑铃.*卧推", "decline-dumbbell-bench-press", "chest", ["chest"], ["triceps"], None),
    (r"下斜.*(卧推|推胸)", "decline-barbell-bench-press", "chest", ["chest"], ["triceps"], None),
    (r"史密斯.*卧推", "smith-machine-bench-press", "chest", ["chest"], ["triceps", "front-deltoids"], None),
    (r"哑铃.*卧推|地板哑铃", "bench-press-dumbbell", "chest", ["chest"], ["triceps", "front-deltoids"], None),
    (r"卧推", "bench-press", "chest", ["chest"], ["triceps", "front-deltoids"], None),
    (r"推胸|胸推|胸部推举", "machine-bench-press", "chest", ["chest"], ["triceps"], None),
    # rear-delt flyes must win over chest flyes
    (r"后束|反向飞鸟|俯身.*飞鸟|俯卧.*飞鸟|蝴蝶机反向", "lying-rear-lateral-raise", "shoulders", ["back-deltoids"], ["upper-back"], None),
    (r"上斜.*飞鸟", "incline-dumbbell-flys", "chest", ["chest"], ["front-deltoids"], None),
    (r"绳索.*(夹胸|飞鸟)|十字夹胸|弹力.*(飞鸟|夹胸)", "cable-crossover", "chest", ["chest"], ["front-deltoids"], None),
    (r"蝴蝶机|器械.*夹|夹胸", "butterfly-machine", "chest", ["chest"], [], None),
    (r"飞鸟", "dumbbell-flys", "chest", ["chest"], ["front-deltoids"], None),
    (r"双杠臂屈伸|吊环双杠", "chest-dips", "chest", ["chest", "triceps"], ["front-deltoids"], None),
    (r"钻石俯卧撑|窄距.*俯卧撑|臂屈伸式俯卧撑", "close-triceps-pushup", "triceps", ["triceps"], ["chest"], None),
    (r"俯卧撑", "push-ups", "chest", ["chest"], ["triceps", "front-deltoids"], None),
    (r"屈臂上拉|屈臂上抬|过头拉|仰卧.*上拉", "dumbbell-bent-arm-pullover", "chest", ["chest"], ["upper-back"], None),

    # ---------------- back ----------------
    (r"反手引体|反手吊环引体|反握.*引体", "chin-ups", "back", ["upper-back"], ["biceps"], None),
    (r"引体|澳式", "pull-ups", "back", ["upper-back"], ["biceps", "back-deltoids"], None),
    (r"直臂下(压|拉)", "straight-arm-push-down", "back", ["upper-back"], [], None),
    (r"反手.*下拉|反握.*下拉", "underhand-pull-downs", "back", ["upper-back"], ["biceps"], None),
    (r"V-?bar下拉|窄距.*下拉|窄握.*下拉|对握.*下拉|平行握.*下拉", "v-bar-pull-down", "back", ["upper-back"], ["biceps"], None),
    (r"下拉", "wide-grip-lat-pull-down", "back", ["upper-back"], ["biceps", "back-deltoids"], None),
    (r"T杆划船|T-bar划船|T杆", "t-bar-rows", "back", ["upper-back"], ["back-deltoids", "biceps"], None),
    (r"直立划船|提拉", "upright-barbell-rows", "shoulders", ["front-deltoids", "trapezius"], [], None),
    (r"反手杠铃划船|俯卧杠铃反手|史密斯反手划船", "reverse-grips-bent-over-barbell-rows", "back", ["upper-back"], ["biceps"], None),
    (r"(坐姿|绳索|器械|悍马|拉杆|挂片|V-bar).*划船|划船.*(坐姿|器械)|大剪刀", "seated-cable-rows", "back", ["upper-back"], ["biceps", "back-deltoids"], None),
    (r"划船", "reverse-grips-bent-over-barbell-rows", "back", ["upper-back"], ["biceps", "lower-back"], None),
    (r"罗马尼亚|直腿硬拉|单腿硬拉", "romanian-dead-lift", "legs", ["hamstring"], ["gluteal", "lower-back"], None),
    (r"哑铃.*硬拉", "dumbbell-dead-lifts", "back", ["lower-back"], ["hamstring", "gluteal"], None),
    (r"史密斯.*硬拉", "smith-machine-dead-lifts", "back", ["lower-back"], ["hamstring", "gluteal"], None),
    (r"硬拉", "barbell-dead-lifts", "back", ["lower-back"], ["hamstring", "gluteal", "trapezius"], None),
    (r"山羊挺身|背屈伸|反向挺身|罗马椅|超人", "hyperextensions", "back", ["lower-back"], ["gluteal", "hamstring"], None),
    (r"早安", "barbell-good-mornings", "back", ["lower-back"], ["hamstring"], None),
    (r"哑铃.*耸肩", "shoulder-shrugs", "back", ["trapezius"], [], None),
    (r"耸肩", "barbell-shrugs", "back", ["trapezius"], [], None),

    # ---------------- shoulders ----------------
    (r"阿诺德", "arnold-press", "shoulders", ["front-deltoids"], ["triceps"], None),
    (r"古巴", "cuban-dumbbell-press", "shoulders", ["front-deltoids"], ["back-deltoids"], None),
    (r"哑铃.*(推肩|推举)|哑铃推肩", "dumbbell-shoulder-press", "shoulders", ["front-deltoids"], ["triceps"], None),
    (r"(器械|悍马|史密斯).*(推举|肩推|推肩)", "seated-shoulder-press-machine", "shoulders", ["front-deltoids"], ["triceps"], None),
    (r"推举|推肩|肩推|倒立撑|派克", "barbell-shoulder-press", "shoulders", ["front-deltoids"], ["triceps", "trapezius"], None),
    (r"绳索.*侧平举|侧拉", "bent-over-lateral-cable-raises", "shoulders", ["front-deltoids"], [], None),
    (r"侧平举", "lateral-dumbbell-raises", "shoulders", ["front-deltoids"], ["trapezius"], None),
    (r"杠铃.*前平举", "front-barbell-raises", "shoulders", ["front-deltoids"], [], None),
    (r"绳索.*前平举", "front-cable-raises", "shoulders", ["front-deltoids"], [], None),
    (r"前平举", "front-dumbbell-raise", "shoulders", ["front-deltoids"], [], None),
    (r"面拉|Y字|T字|W字|外旋|内旋", None, "shoulders", ["back-deltoids"], ["trapezius"], None),

    # ---------------- arms ----------------
    (r"手腕|腕弯举|腕屈", None, "forearm", ["forearm"], [], None),
    # leg curls must win over biceps curls
    (r"坐姿.*腿弯举", "seated-leg-curl", "legs", ["hamstring"], [], None),
    (r"站姿.*腿弯举", "standing-leg-curls", "legs", ["hamstring"], [], None),
    (r"腿弯举|腘绳肌", "lying-leg-curl-machine", "legs", ["hamstring"], ["calves"], None),
    (r"绳索.*锤式|锤式.*绳索", "hammer-curls-with-rope-and-cable", "biceps", ["biceps"], ["forearm"], None),
    (r"锤式弯举|锤式.*弯举|锤式交替弯举", "biceps-hammer-curl-with-dumbbell", "biceps", ["biceps"], ["forearm"], None),
    (r"牧师|斯科特", "preacher-curl-with-barbell", "biceps", ["biceps"], [], None),
    (r"集中弯举", "concentration-curls-with-dumbbell", "biceps", ["biceps"], [], None),
    (r"上斜.*弯举", "alternating-incline-curl-with-dumbbell", "biceps", ["biceps"], [], None),
    (r"蜘蛛弯举", "spider-curl-with-barbell", "biceps", ["biceps"], [], None),
    (r"佐特曼", "zottman-curl-with-dumbbells", "biceps", ["biceps"], ["forearm"], None),
    (r"拖式弯举", "drag-curl-with-barbell", "biceps", ["biceps"], [], None),
    (r"绳索.*弯举", "standing-biceps-curl-with-cable", "biceps", ["biceps"], [], None),
    (r"器械.*弯举", "biceps-curl-with-machine", "biceps", ["biceps"], [], None),
    (r"EZ|曲杆.*弯举", "ez-bar-curl-with-barbell", "biceps", ["biceps"], ["forearm"], None),
    (r"杠铃.*弯举", "biceps-curls-with-barbell", "biceps", ["biceps"], ["forearm"], None),
    (r"弯举", "biceps-curl-with-dumbbell", "biceps", ["biceps"], ["forearm"], None),
    (r"V-?Bar.*下压", "triceps-pushdown-with-v-bar-and-cable", "triceps", ["triceps"], [], None),
    (r"绳索.*(过头|过顶).*(臂屈伸|伸展)", "kneeling-triceps-extension-with-cable", "triceps", ["triceps"], [], None),
    (r"反手.*(下压|臂屈伸)|反握.*下压", "reverse-grip-triceps-pushdown", "triceps", ["triceps"], [], None),
    (r"直杆.*下压|铁杆.*下压|SZ杆",  "triceps-pushdown-with-cable", "triceps", ["triceps"], [], None),
    (r"绳索.*(下压|臂屈伸)|三头下压|三头压", "triceps-pushdown-with-rope-and-cable", "triceps", ["triceps"], [], None),
    (r"下压", "triceps-pushdown-with-cable", "triceps", ["triceps"], [], None),
    (r"碎颅|仰卧.*(臂屈伸|三头)|JM", "lying-triceps-press-with-barbell", "triceps", ["triceps"], [], None),
    (r"杠铃.*(过头|颈后).*臂屈伸", "seated-overhead-triceps-extension-with-barbell", "triceps", ["triceps"], [], None),
    (r"(过头|颈后|坐姿).*(臂屈伸|三头)", "seated-two-arm-triceps-extension-with-dumbbell", "triceps", ["triceps"], [], None),
    (r"凳上臂屈伸|椅子.*臂屈伸|平板臂屈伸|反身臂屈伸", "bench-dips", "triceps", ["triceps"], ["chest"], None),
    (r"俯身.*(臂屈伸|三头)|哑铃臂屈伸|臂屈伸（单）|哑铃.*三头", "triceps-kickback-with-dumbbell", "triceps", ["triceps"], [], None),
    (r"臂屈伸|三头", "triceps-pushdown-with-cable", "triceps", ["triceps"], [], None),

    # ---------------- legs ----------------
    (r"前蹲|前架.*蹲", "front-squat-with-barbell", "legs", ["quadriceps"], ["gluteal", "abs"], None),
    (r"哈克", "hack-squat-machine", "legs", ["quadriceps"], ["gluteal"], None),
    (r"史密斯.*(深蹲|坐蹲)", "smith-machine-squats", "legs", ["quadriceps"], ["gluteal"], None),
    (r"箭步走|弓步走", "walking-lunges", "legs", ["quadriceps", "gluteal"], ["hamstring"], None),
    (r"杠铃.*(箭步|弓步|保加利亚)", "barbell-lunges", "legs", ["quadriceps", "gluteal"], ["hamstring"], None),
    (r"箭步|弓步|保加利亚|分腿蹲", "dumbbell-lunges", "legs", ["quadriceps", "gluteal"], ["hamstring"], None),
    (r"相扑", "pile-squat-with-dumbbell", "legs", ["quadriceps", "adductor"], ["gluteal"], None),
    (r"哑铃.*深蹲|酒杯|壶铃.*蹲", "squats-using-dumbbells", "legs", ["quadriceps"], ["gluteal"], None),
    (r"上步|登阶|台阶|上凳", "step-ups-with-dumbbells", "legs", ["quadriceps", "gluteal"], [], None),
    (r"深蹲|蹲", "barbell-squat", "legs", ["quadriceps"], ["gluteal", "hamstring", "lower-back"], None),
    (r"腿举|倒蹬", "leg-press", "legs", ["quadriceps"], ["gluteal", "hamstring"], None),
    (r"腿屈伸", "leg-extensions", "legs", ["quadriceps"], [], None),
    (r"坐姿.*提踵", "seated-calf-raise-using-machine", "calves", ["calves"], [], None),
    (r"驴式提踵", "donkey-calf-raises", "calves", ["calves"], [], None),
    (r"提踵|踮脚", "standing-calf-raises-using-machine", "calves", ["calves"], [], None),
    (r"内收", "thigh-adductor", "legs", ["adductor"], [], None),
    (r"外展|蚌式", "thigh-abductor", "glutes", ["abductors", "gluteal"], [], None),
    (r"臀冲|臀桥|臀推|桥式|髋推|髋.*上抬",  "bridging", "glutes", ["gluteal"], ["hamstring"], None),
    (r"后踢|驴踢|踢腿|侧踢|后蹬|后摆腿|上踢", "one-legged-cable-kickback", "glutes", ["gluteal"], ["hamstring"], None),

    # ---------------- core ----------------
    (r"绳索.*卷腹|跪姿卷腹", "seated-ab-crunch-with-cable", "core", ["abs"], [], None),
    (r"健腹轮|腹肌轮|滚轮|ab ?roll", "ab-rollout-on-knees-with-barbell", "core", ["abs"], ["lower-back"], None),
    (r"侧屈|体侧屈|侧弯", "side-bend-with-dumbbell", "core", ["obliques"], [], None),
    (r"侧平板|侧桥", "side-plank", "core", ["obliques"], ["abs"], None),
    (r"空中单车|自行车卷腹|交叉卷腹|对角卷腹", "air-bike", "core", ["abs", "obliques"], [], None),
    (r"下斜.*卷腹", "decline-crunch", "core", ["abs"], [], None),
    (r"卷腹|仰卧起坐", "crunches", "core", ["abs"], [], None),
    (r"举腿|抬腿|提膝|悬垂", "flat-bench-leg-raises", "core", ["abs"], ["obliques"], None),
    (r"平板|支撑|登山者|转体|转腰|扭转|死虫|鸟狗|V字|剪刀腿|触脚跟|Pallof|熊爬|收腹|仰卧起|腹|直腿行进|单腿上举|摆腿|风车|起身|侧身", None, "core", ["abs", "obliques"], [], None),
    # neck
    (r"颈|头后仰|下巴", None, "other", ["neck"], [], None),
    # olympic / ballistic full-body lifts
    (r"高翻|抓举|挺举|火箭推|翻举|甩|摆荡|地雷杆", None, "other", ["quadriceps", "gluteal", "front-deltoids"], ["trapezius"], None),
    (r"前推|上推|pallor推|鹦鹉螺|前拉|单手拉杆|杆扩胸|斜凳胸背扩|肩胛", None, "other", [], [], None),
    (r"螃|鸭式|蟹|提腿|滑冰|滑地|拉穿|拉动|摆动|椅式起身|挺身|超伸|大腿外侧", None, "glutes", ["gluteal"], ["abductors"], None),
]

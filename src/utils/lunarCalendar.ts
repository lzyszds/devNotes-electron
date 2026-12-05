/*
 * 中国农历、二十四节气、干支历、法定节假日、传统老黄历（宜忌/冲煞/值神/时辰吉凶）与「择吉看日子」纯算法引擎。
 *
 * 覆盖 1900–2100 年完整农历数据表（含闰月与大小月），零外部依赖，离线可用。
 */

/** 1900-2100 年农历编码表 */
const LUNAR_INFO: number[] = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x092e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520,
]

const TIAN_GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const DI_ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
const ZODIAC = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪']

const LUNAR_MONTH_NAMES = [
  '正月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '冬月', '腊月',
]

const LUNAR_DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

const SOLAR_TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分',
  '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分',
  '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
]

const SOLAR_TERM_INFO = [
  0, 21208, 42467, 63836, 85337, 107014, 128867, 150921, 173149, 195551, 218072, 240693,
  263343, 285989, 308563, 331033, 353350, 375494, 397447, 419210, 440795, 462224, 483532, 504758,
]

/** 十二建除值神 */
const JIAN_CHU = ['建', '除', '满', '平', '定', '执', '破', '危', '成', '收', '开', '闭']

/** 十二值神（黄道黑道） */
const ZHI_SHEN = [
  { name: '青龙', luck: '黄道吉日' },
  { name: '明堂', luck: '黄道吉日' },
  { name: '天刑', luck: '黑道日' },
  { name: '朱雀', luck: '黑道日' },
  { name: '金匮', luck: '黄道吉日' },
  { name: '天德', luck: '黄道吉日' },
  { name: '白虎', luck: '黑道日' },
  { name: '玉堂', luck: '黄道吉日' },
  { name: '天牢', luck: '黑道日' },
  { name: '玄武', luck: '黑道日' },
  { name: '司命', luck: '黄道吉日' },
  { name: '勾陈', luck: '黑道日' },
]

/** 根据建除十二神映射传统黄历宜忌 */
const JIAN_CHU_YI_JI: Record<string, { yi: string[]; ji: string[] }> = {
  建: {
    yi: ['出行', '上任', '会友', '祈福', '求嗣', '安床'],
    ji: ['动土', '开仓', '嫁娶', '搬家', '新船下水'],
  },
  除: {
    yi: ['解除', '沐浴', '扫舍', '求医', '出行', '祈福'],
    ji: ['嫁娶', '远行', '签约', '赴任', '动土'],
  },
  满: {
    yi: ['祈福', '嫁娶', '开业', '搬家', '签约', '祭祀'],
    ji: ['动土', '求医', '栽种', '安葬', '词讼'],
  },
  平: {
    yi: ['修造', '扫舍', '祭祀', '纳采', '安床'],
    ji: ['祈福', '求嗣', '动土', '嫁娶', '开业'],
  },
  定: {
    yi: ['嫁娶', '祈福', '签约', '开业', '安床', '出行'],
    ji: ['词讼', '动土', '远行', '求医', '置业'],
  },
  执: {
    yi: ['祭祀', '祈福', '修造', '纳采', '签约', '捕捉'],
    ji: ['开业', '搬家', '出行', '远行', '动土'],
  },
  破: {
    yi: ['求医', '破屋', '解除', '坏垣', '祭祀'],
    ji: ['嫁娶', '签约', '开业', '搬家', '出行', '动土'],
  },
  危: {
    yi: ['安床', '祭祀', '祈福', '纳采', '出行'],
    ji: ['登高', '行船', '动土', '搬家', '开业'],
  },
  成: {
    yi: ['开业', '嫁娶', '搬家', '签约', '出行', '祈福', '入学'],
    ji: ['词讼', '争执', '打官司'],
  },
  收: {
    yi: ['纳财', '签约', '嫁娶', '修造', '祭祀', '入学'],
    ji: ['安葬', '出行', '动土', '求医', '针灸'],
  },
  开: {
    yi: ['出行', '搬家', '开业', '嫁娶', '签约', '祈福', '安床'],
    ji: ['动土', '安葬', '伐木'],
  },
  闭: {
    yi: ['祭祀', '祈福', '筑堤', '修造', '纳财'],
    ji: ['出行', '求医', '手术', '开业', '搬家', '嫁娶'],
  },
}

const PENG_ZU_GAN: Record<string, string> = {
  甲: '甲不开仓财物耗散',
  乙: '乙不栽植千株不长',
  丙: '丙不修灶必见灾殃',
  丁: '丁不剃头头必生疮',
  戊: '戊不受田田主不祥',
  己: '己不破券二比并亡',
  庚: '庚不经络织机虚张',
  辛: '辛不合酱主人不尝',
  壬: '壬不泱水更难提防',
  癸: '癸不词讼理弱敌强',
}

const PENG_ZU_ZHI: Record<string, string> = {
  子: '子不问卜自惹祸殃',
  丑: '丑不冠带主不还乡',
  寅: '寅不祭祀神鬼不尝',
  卯: '卯不穿井水泉不香',
  辰: '辰不哭泣必主重丧',
  巳: '巳不远行财物伏藏',
  午: '午不苫盖屋主更张',
  未: '未不服药毒气入肠',
  申: '申不安床鬼祟入房',
  酉: '酉不宴客醉坐颠狂',
  戌: '戌不吃犬作怪上床',
  亥: '亥不嫁娶不利新郎',
}

const NA_YIN_MAP: Record<string, string> = {
  甲子: '海中金', 乙丑: '海中金', 丙寅: '炉中火', 丁卯: '炉中火',
  戊辰: '大林木', 己巳: '大林木', 庚午: '路旁土', 辛未: '路旁土',
  壬申: '剑锋金', 癸酉: '剑锋金', 甲戌: '山头火', 乙亥: '山头火',
  丙子: '涧下水', 丁丑: '涧下水', 戊寅: '城头土', 己卯: '城头土',
  庚辰: '白蜡金', 辛巳: '白蜡金', 壬午: '杨柳木', 癸未: '杨柳木',
  甲申: '泉中水', 乙酉: '泉中水', 丙戌: '屋上土', 丁亥: '屋上土',
  戊子: '霹雳火', 己丑: '霹雳火', 庚寅: '松柏木', 辛卯: '松柏木',
  壬辰: '长流水', 癸巳: '长流水', 甲午: '砂中金', 乙未: '砂中金',
  丙申: '山下火', 丁酉: '山下火', 戊戌: '平地木', 己亥: '平地木',
  庚子: '壁上土', 辛丑: '壁上土', 壬寅: '金箔金', 癸卯: '金箔金',
  甲辰: '覆灯火', 乙巳: '覆灯火', 丙午: '天河水', 丁未: '天河水',
  戊申: '大驿土', 己酉: '大驿土', 庚戌: '钗钏金', 辛亥: '钗钏金',
  壬子: '桑柘木', 癸丑: '桑柘木', 甲寅: '大溪水', 乙卯: '大溪水',
  丙辰: '沙中土', 丁巳: '沙中土', 戊午: '天上火', 己未: '天上火',
  庚申: '石榴木', 辛酉: '石榴木', 壬戌: '大海水', 癸亥: '大海水',
}

function lYearDays(y: number): number {
  let sum = 348
  const info = LUNAR_INFO[y - 1900]
  for (let i = 0x8000; i > 0x8; i >>= 1) {
    sum += info & i ? 1 : 0
  }
  return sum + leapDays(y)
}

function leapMonth(y: number): number {
  return LUNAR_INFO[y - 1900] & 0xf
}

function leapDays(y: number): number {
  if (leapMonth(y)) {
    return LUNAR_INFO[y - 1900] & 0x10000 ? 30 : 29
  }
  return 0
}

function monthDays(y: number, m: number): number {
  return LUNAR_INFO[y - 1900] & (0x10000 >> m) ? 30 : 29
}

/** 计算某公历年某节气的公历日（1-31） */
function getTermDay(y: number, n: number): number {
  const offDate = new Date(
    31556925974.7 * (y - 1900) +
      SOLAR_TERM_INFO[n] * 60000 +
      Date.UTC(1900, 0, 6, 2, 5)
  )
  return offDate.getUTCDate()
}

/** 获取指定公历日期的二十四节气名称（若当天不是节气则返回 null） */
export function getSolarTerm(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100) return null
  const termIndex1 = (month - 1) * 2
  const termIndex2 = (month - 1) * 2 + 1
  if (getTermDay(year, termIndex1) === day) return SOLAR_TERMS[termIndex1]
  if (getTermDay(year, termIndex2) === day) return SOLAR_TERMS[termIndex2]
  return null
}

/** 公历节日表 */
const SOLAR_FESTIVALS: Record<string, { name: string; isHoliday?: boolean }> = {
  '01-01': { name: '元旦', isHoliday: true },
  '02-14': { name: '情人节' },
  '03-08': { name: '妇女节' },
  '03-12': { name: '植树节' },
  '04-01': { name: '愚人节' },
  '05-01': { name: '劳动节', isHoliday: true },
  '05-04': { name: '青年节' },
  '06-01': { name: '儿童节' },
  '07-01': { name: '建党节' },
  '08-01': { name: '建军节' },
  '09-10': { name: '教师节' },
  '10-01': { name: '国庆节', isHoliday: true },
  '10-24': { name: '程序员节' },
  '10-31': { name: '万圣节', isHoliday: true },
  '11-11': { name: '双十一' },
  '12-24': { name: '平安夜' },
  '12-25': { name: '圣诞节' },
}

/** 农历传统节日表 */
const LUNAR_FESTIVALS: Record<string, { name: string; isHoliday?: boolean }> = {
  '1-1': { name: '春节', isHoliday: true },
  '1-15': { name: '元宵节', isHoliday: true },
  '2-2': { name: '龙抬头' },
  '5-5': { name: '端午节', isHoliday: true },
  '7-7': { name: '七夕节' },
  '7-15': { name: '中元节' },
  '8-15': { name: '中秋节', isHoliday: true },
  '9-9': { name: '重阳节' },
  '10-1': { name: '寒衣节' },
  '10-15': { name: '下元节', isHoliday: true },
  '12-8': { name: '腊八节' },
  '12-23': { name: '北方小年' },
  '12-24': { name: '南方小年' },
}

/**
 * 2025–2026 中国国务院法定节假日放假与调休安排表
 * rest = 法定放假休息，work = 周末补班
 */
export const STATUTORY_SCHEDULE: Record<string, { type: 'rest' | 'work'; label: string }> = {
  // 2025
  '2025-01-01': { type: 'rest', label: '元旦' },
  '2025-01-26': { type: 'work', label: '春节补班' },
  '2025-01-28': { type: 'rest', label: '除夕' },
  '2025-01-29': { type: 'rest', label: '春节' },
  '2025-01-30': { type: 'rest', label: '春节' },
  '2025-01-31': { type: 'rest', label: '春节' },
  '2025-02-01': { type: 'rest', label: '春节' },
  '2025-02-02': { type: 'rest', label: '春节' },
  '2025-02-03': { type: 'rest', label: '春节' },
  '2025-02-04': { type: 'rest', label: '春节' },
  '2025-02-08': { type: 'work', label: '春节补班' },
  '2025-04-04': { type: 'rest', label: '清明节' },
  '2025-04-05': { type: 'rest', label: '清明节' },
  '2025-04-06': { type: 'rest', label: '清明节' },
  '2025-04-27': { type: 'work', label: '劳动节补班' },
  '2025-05-01': { type: 'rest', label: '劳动节' },
  '2025-05-02': { type: 'rest', label: '劳动节' },
  '2025-05-03': { type: 'rest', label: '劳动节' },
  '2025-05-04': { type: 'rest', label: '劳动节' },
  '2025-05-05': { type: 'rest', label: '劳动节' },
  '2025-05-31': { type: 'rest', label: '端午节' },
  '2025-06-01': { type: 'rest', label: '端午节' },
  '2025-06-02': { type: 'rest', label: '端午节' },
  '2025-09-28': { type: 'work', label: '国庆补班' },
  '2025-10-01': { type: 'rest', label: '国庆节' },
  '2025-10-02': { type: 'rest', label: '国庆节' },
  '2025-10-03': { type: 'rest', label: '国庆节' },
  '2025-10-04': { type: 'rest', label: '国庆节' },
  '2025-10-05': { type: 'rest', label: '国庆节' },
  '2025-10-06': { type: 'rest', label: '中秋节' },
  '2025-10-07': { type: 'rest', label: '国庆节' },
  '2025-10-08': { type: 'rest', label: '国庆节' },
  '2025-10-11': { type: 'work', label: '国庆补班' },

  // 2026
  '2026-01-01': { type: 'rest', label: '元旦' },
  '2026-01-02': { type: 'rest', label: '元旦' },
  '2026-01-03': { type: 'rest', label: '元旦' },
  '2026-01-04': { type: 'work', label: '元旦补班' },
  '2026-02-15': { type: 'work', label: '春节补班' },
  '2026-02-16': { type: 'rest', label: '除夕' },
  '2026-02-17': { type: 'rest', label: '春节' },
  '2026-02-18': { type: 'rest', label: '春节' },
  '2026-02-19': { type: 'rest', label: '春节' },
  '2026-02-20': { type: 'rest', label: '春节' },
  '2026-02-21': { type: 'rest', label: '春节' },
  '2026-02-22': { type: 'rest', label: '春节' },
  '2026-02-23': { type: 'rest', label: '春节' },
  '2026-02-28': { type: 'work', label: '春节补班' },
  '2026-04-04': { type: 'rest', label: '清明节' },
  '2026-04-05': { type: 'rest', label: '清明节' },
  '2026-04-06': { type: 'rest', label: '清明节' },
  '2026-04-26': { type: 'work', label: '劳动节补班' },
  '2026-05-01': { type: 'rest', label: '劳动节' },
  '2026-05-02': { type: 'rest', label: '劳动节' },
  '2026-05-03': { type: 'rest', label: '劳动节' },
  '2026-05-04': { type: 'rest', label: '劳动节' },
  '2026-05-05': { type: 'rest', label: '劳动节' },
  '2026-05-09': { type: 'work', label: '劳动节补班' },
  '2026-06-19': { type: 'rest', label: '端午节' },
  '2026-06-20': { type: 'rest', label: '端午节' },
  '2026-06-21': { type: 'rest', label: '端午节' },
  '2026-09-25': { type: 'rest', label: '中秋节' },
  '2026-09-26': { type: 'rest', label: '中秋节' },
  '2026-09-27': { type: 'rest', label: '中秋节' },
  '2026-09-20': { type: 'work', label: '国庆补班' },
  '2026-10-01': { type: 'rest', label: '国庆节' },
  '2026-10-02': { type: 'rest', label: '国庆节' },
  '2026-10-03': { type: 'rest', label: '国庆节' },
  '2026-10-04': { type: 'rest', label: '国庆节' },
  '2026-10-05': { type: 'rest', label: '国庆节' },
  '2026-10-06': { type: 'rest', label: '国庆节' },
  '2026-10-07': { type: 'rest', label: '国庆节' },
  '2026-10-10': { type: 'work', label: '国庆补班' },
}

export interface ShiChenFortune {
  zhi: string
  label: string
  timeRange: string
  ganZhi: string
  isLucky: boolean
}

export interface LunarDayDetail {
  dateKey: string // YYYY-MM-DD
  solarYear: number
  solarMonth: number
  solarDay: number
  weekday: number // 0=周日 .. 6=周六
  weekdayCN: string
  lunarYear: number
  lunarMonth: number
  lunarDay: number
  isLeap: boolean
  lunarMonthText: string // 如 "十月" 或 "闰六月"
  lunarDayText: string // 如 "初二"
  lunarFullText: string // 如 "十月初二"
  /** 日历格子副标题：优先显示节日 > 节气 > 初一显示月份 > 农历日 */
  cellSubText: string
  cellSubType: 'festival' | 'solarTerm' | 'lunarMonth' | 'lunarDay'
  solarTerm: string | null
  festival: string | null
  statutory?: { type: 'rest' | 'work'; label: string }
  ganZhiYear: string
  ganZhiMonth: string
  ganZhiDay: string
  zodiac: string
  naYin: string
  jianChu: string
  zhiShen: string
  zhiShenLuck: string
  chongSha: string
  pengZu: string
  yi: string[]
  ji: string[]
  shiChen: ShiChenFortune[]
}

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function formatDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y || 2026, (m || 1) - 1, d || 1)
}

/**
 * 计算任意公历日期的完整农历、节气、干支、黄历宜忌详情
 */
export function getLunarDayDetail(dateInput: Date | string): LunarDayDetail {
  const d = typeof dateInput === 'string' ? parseDateKey(dateInput) : dateInput
  const solarYear = d.getFullYear()
  const solarMonth = d.getMonth() + 1
  const solarDay = d.getDate()
  const weekday = d.getDay()
  const dateKey = formatDateKey(d)

  // 距离 1900-01-31（农历 1900 正月初一）的整天数
  const baseDate = Date.UTC(1900, 0, 31)
  const targetUTC = Date.UTC(solarYear, solarMonth - 1, solarDay)
  let offset = Math.floor((targetUTC - baseDate) / 86400000)

  let i = 1900
  let temp = 0
  for (i = 1900; i < 2101 && offset > 0; i++) {
    temp = lYearDays(i)
    offset -= temp
  }
  if (offset < 0) {
    offset += temp
    i--
  }

  const lunarYear = i
  const leap = leapMonth(i)
  let isLeap = false

  for (i = 1; i < 13 && offset > 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i
      isLeap = true
      temp = leapDays(lunarYear)
    } else {
      temp = monthDays(lunarYear, i)
    }
    if (isLeap && i === leap + 1) isLeap = false
    offset -= temp
  }

  if (offset === 0 && leap > 0 && i === leap + 1) {
    if (isLeap) {
      isLeap = false
    } else {
      isLeap = true
      --i
    }
  }
  if (offset < 0) {
    offset += temp
    --i
  }

  const lunarMonth = Math.max(1, Math.min(12, i))
  const lunarDay = Math.max(1, Math.min(30, offset + 1))

  const lunarMonthText = `${isLeap ? '闰' : ''}${LUNAR_MONTH_NAMES[lunarMonth - 1] || '正月'}`
  const lunarDayText = LUNAR_DAY_NAMES[lunarDay - 1] || '初一'
  const lunarFullText = `${lunarMonthText}${lunarDayText}`

  // 干支年（以立春或农历年为界，这里采用年柱基准）
  const yearGanIdx = ((lunarYear - 4) % 10 + 10) % 10
  const yearZhiIdx = ((lunarYear - 4) % 12 + 12) % 12
  const ganZhiYear = `${TIAN_GAN[yearGanIdx]}${DI_ZHI[yearZhiIdx]}`
  const zodiac = ZODIAC[yearZhiIdx]

  // 干支月（五虎遁月法）
  const monthZhiIdx = (lunarMonth + 1) % 12
  const monthGanStart = ((yearGanIdx % 5) * 2 + 2) % 10
  const monthGanIdx = (monthGanStart + lunarMonth - 1) % 10
  const ganZhiMonth = `${TIAN_GAN[monthGanIdx]}${DI_ZHI[monthZhiIdx]}`

  // 干支日（1900-01-31 为甲辰日，序号 40）
  const totalDaysFrom1900 = Math.floor((targetUTC - Date.UTC(1900, 0, 31)) / 86400000)
  const dayCycle = ((totalDaysFrom1900 + 40) % 60 + 60) % 60
  const dayGanIdx = dayCycle % 10
  const dayZhiIdx = dayCycle % 12
  const ganZhiDay = `${TIAN_GAN[dayGanIdx]}${DI_ZHI[dayZhiIdx]}`

  // 纳音五行
  const naYin = NA_YIN_MAP[ganZhiDay] || '海中金'

  // 十二建除 & 十二值神
  const jianIdx = ((dayZhiIdx - monthZhiIdx) % 12 + 12) % 12
  const jianChu = JIAN_CHU[jianIdx]
  const zhiShenItem = ZHI_SHEN[((dayZhiIdx + lunarMonth * 2) % 12 + 12) % 12]

  // 冲煞
  const chongZhiIdx = (dayZhiIdx + 6) % 12
  const shaDirs = ['南', '东', '北', '西']
  const chongSha = `冲${ZODIAC[chongZhiIdx]}(${TIAN_GAN[(dayGanIdx + 6) % 10]}${DI_ZHI[chongZhiIdx]})煞${shaDirs[dayZhiIdx % 4]}`

  // 彭祖百忌
  const pengZu = `${PENG_ZU_GAN[TIAN_GAN[dayGanIdx]]} · ${PENG_ZU_ZHI[DI_ZHI[dayZhiIdx]]}`

  // 宜忌
  const baseYiJi = JIAN_CHU_YI_JI[jianChu] || JIAN_CHU_YI_JI['开']
  const yi = [...baseYiJi.yi]
  const ji = [...baseYiJi.ji]

  // 十二时辰吉凶
  const shiChenRanges = [
    '23:00-01:00', '01:00-03:00', '03:00-05:00', '05:00-07:00',
    '07:00-09:00', '09:00-11:00', '11:00-13:00', '13:00-15:00',
    '15:00-17:00', '17:00-19:00', '19:00-21:00', '21:00-23:00',
  ]
  const shiGanStart = (dayGanIdx % 5) * 2
  const shiChen: ShiChenFortune[] = DI_ZHI.map((zhi, idx) => {
    const sGan = TIAN_GAN[(shiGanStart + idx) % 10]
    const lucky = [0, 1, 4, 5, 7, 10].includes((idx + dayZhiIdx) % 12)
    return {
      zhi,
      label: `${zhi}时`,
      timeRange: shiChenRanges[idx],
      ganZhi: `${sGan}${zhi}`,
      isLucky: lucky,
    }
  })

  // 节气与节日
  const solarTerm = getSolarTerm(solarYear, solarMonth, solarDay)
  const mmdd = `${String(solarMonth).padStart(2, '0')}-${String(solarDay).padStart(2, '0')}`
  const lunarKey = `${lunarMonth}-${lunarDay}`

  let festival: string | null = null
  // 判断除夕（腊月最后一天）
  if (!isLeap && lunarMonth === 12 && lunarDay === monthDays(lunarYear, 12)) {
    festival = '除夕'
  } else if (!isLeap && LUNAR_FESTIVALS[lunarKey]) {
    festival = LUNAR_FESTIVALS[lunarKey].name
  } else if (SOLAR_FESTIVALS[mmdd]) {
    festival = SOLAR_FESTIVALS[mmdd].name
  } else if (solarTerm === '清明') {
    festival = '清明节'
  }

  // 日历格子副文案优先级：节日 > 节气 > 初一显示月份 > 农历日
  let cellSubText = lunarDayText
  let cellSubType: LunarDayDetail['cellSubType'] = 'lunarDay'

  if (festival) {
    cellSubText = festival
    cellSubType = 'festival'
  } else if (solarTerm) {
    cellSubText = solarTerm
    cellSubType = 'solarTerm'
  } else if (lunarDay === 1) {
    cellSubText = lunarMonthText
    cellSubType = 'lunarMonth'
  }

  return {
    dateKey,
    solarYear,
    solarMonth,
    solarDay,
    weekday,
    weekdayCN: WEEKDAY_CN[weekday],
    lunarYear,
    lunarMonth,
    lunarDay,
    isLeap,
    lunarMonthText,
    lunarDayText,
    lunarFullText,
    cellSubText,
    cellSubType,
    solarTerm,
    festival,
    statutory: STATUTORY_SCHEDULE[dateKey],
    ganZhiYear,
    ganZhiMonth,
    ganZhiDay,
    zodiac,
    naYin,
    jianChu,
    zhiShen: zhiShenItem.name,
    zhiShenLuck: zhiShenItem.luck,
    chongSha,
    pengZu,
    yi,
    ji,
    shiChen,
  }
}

/** 择吉「看日子」支持查询的高频事项分类 */
export const AUSPICIOUS_TOPICS = [
  { id: '出行', label: '出行 · 旅游', desc: '远行、出差、旅游度假' },
  { id: '搬家', label: '搬家 · 入宅', desc: '乔迁新居、搬迁办公室' },
  { id: '嫁娶', label: '嫁娶 · 领证', desc: '结婚登记、婚宴嫁娶' },
  { id: '开业', label: '开业 · 开市', desc: '新店开业、项目上线、开工' },
  { id: '签约', label: '签约 · 交易', desc: '合同签署、商务合作、置业' },
  { id: '祈福', label: '祈福 · 求嗣', desc: '祈求平安、庙宇祈福' },
  { id: '安床', label: '安床 · 置家', desc: '安置睡床、卧室布置' },
  { id: '求医', label: '求医 · 体检', desc: '体检问诊、调理养生' },
] as const

export interface AuspiciousDayMatch {
  detail: LunarDayDetail
  daysFromNow: number
  isWeekend: boolean
}

/**
 * 择吉看日子搜索：从指定起始日期往后扫描 N 天，找出「宜」中包含目标事项的吉日
 */
export function findAuspiciousDays(options: {
  startDate: Date
  topic: string
  rangeDays: number
  weekendOnly?: boolean
}): AuspiciousDayMatch[] {
  const { startDate, topic, rangeDays, weekendOnly } = options
  const results: AuspiciousDayMatch[] = []
  const base = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate())

  for (let i = 0; i < rangeDays; i++) {
    const cur = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i)
    const detail = getLunarDayDetail(cur)
    const isWeekend = detail.weekday === 0 || detail.weekday === 6
    if (weekendOnly && !isWeekend && detail.statutory?.type !== 'rest') continue
    if (detail.yi.includes(topic)) {
      results.push({
        detail,
        daysFromNow: i,
        isWeekend,
      })
    }
  }
  return results
}

/**
 * 计算某个日期所在的周一 00:00:00，用于计算大小周（以周为单位交替）
 */
export function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const day = copy.getDay()
  const diff = day === 0 ? -6 : 1 - day
  copy.setDate(copy.getDate() + diff)
  copy.setHours(0, 0, 0, 0)
  return copy
}

export type WorkScheduleMode = 'big-small' | 'standard-Weekend'

/**
 * 判断某一周是否为「单休（大周，周六上班）」：
 * - mode === 'standard-Weekend' 时：根据 standardSubMode ('double' 双休 | 'single' 单休) 固定返回
 * - mode === 'big-small'（大小周交替）时：以 anchorMondayDateKey 所在周为基准周，
 *   按相差的整周数奇偶交替计算单休/双休
 */
export function isWeekSingleRest(options: {
  targetDate: Date
  mode: WorkScheduleMode
  anchorMondayKey: string
  anchorIsSingleRest: boolean
  standardSubMode: 'double' | 'single'
}): boolean {
  const { targetDate, mode, anchorMondayKey, anchorIsSingleRest, standardSubMode } = options
  if (mode === 'standard-Weekend') {
    return standardSubMode === 'single'
  }
  const targetMonday = getMondayOfWeek(targetDate)
  const anchorMonday = getMondayOfWeek(parseDateKey(anchorMondayKey))
  const diffWeeks = Math.round((targetMonday.getTime() - anchorMonday.getTime()) / (7 * 86400000))
  const isEvenWeek = Math.abs(diffWeeks) % 2 === 0
  return isEvenWeek ? anchorIsSingleRest : !anchorIsSingleRest
}

/**
 * 判断某一天是「上班日」还是「休息日」：
 * 1. 法定节假日调休表优先（法定休 = rest，法定补班 = work）
 * 2. 周一至周五：上班日
 * 3. 周日：休息日
 * 4. 周六：若当周为「单休（大周）」则为上班日，否则为休息日
 */
export function getDayWorkStatus(
  date: Date,
  schedule: {
    mode: WorkScheduleMode
    anchorMondayKey: string
    anchorIsSingleRest: boolean
    standardSubMode: 'double' | 'single'
  }
): 'work' | 'rest' {
  const key = formatDateKey(date)
  const stat = STATUTORY_SCHEDULE[key]
  if (stat) return stat.type

  const wd = date.getDay()
  if (wd >= 1 && wd <= 5) return 'work'
  if (wd === 0) return 'rest'

  // 周六：看当周是单休还是双休
  const singleRest = isWeekSingleRest({
    targetDate: date,
    ...schedule,
  })
  return singleRest ? 'work' : 'rest'
}

/** ISO 周序号（周一为一周之首），日历「第 N 周」刻码用 */
export function getIsoWeek(date: Date): number {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7))
  const firstThursday = new Date(d.getFullYear(), 0, 4)
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7)
}


/** 从 dateKey 起往后找最近一个节气（同一天也算），日历头部「距大雪 3 天」用 */
export function getNextSolarTerm(dateKey: string): { name: string; dateKey: string; days: number } | null {
  const start = parseDateKey(dateKey)
  const probe = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  probe.setDate(probe.getDate() - 4)
  for (let i = 0; i < 66; i++) {
    const cur = new Date(probe.getFullYear(), probe.getMonth(), probe.getDate() + i)
    const term = getSolarTerm(cur.getFullYear(), cur.getMonth() + 1, cur.getDate())
    if (!term) continue
    const key = formatDateKey(cur)
    const days = Math.round((Date.UTC(cur.getFullYear(), cur.getMonth(), cur.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000)
    if (days >= 0) return { name: term, dateKey: key, days }
  }
  return null
}

/** 数字转中文（月标题的「腊月」用）：11 → 十一，12 → 十二 */
export const CN_MONTH_NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']

/*
 * 兼容入口：TagLabel 一族（stripEmoji / regionFromFlag / groupIconOf / CountryFlag /
 * RegionBadge …）已搬到 @/components/ui/TagLabel，因为策略组卡、延迟胶囊这些
 * 公共件也要用它们。这里只做转出，代理页内部的旧导入不用一次性全改。
 * 新代码请直接 from '@/components/ui'。
 */
export * from '@/components/ui/TagLabel'

import { t } from './language'

export const msr = 'ltx-msr'

export const msrGuide = t(
  '连接 1–5 张图。可勾选「末图作背景」，第 5 张自动作背景。音色参考可选，依次对应主体 1、主体 2，每段取前 5 秒。对白写在提示词里。',
  'Use 1–5 images. You can set the last image as background. A fifth image is always the background. Optional voices match subjects 1 and 2. Only the first 5 s of each clip are used. Write dialogue in the prompt.',
)

export function msrQuality(resolution?: string) {
  return resolution === '960p'
    ? t('960p · 2× 精修 · 8 + 3 步', '960p · 2× refine · 8 + 3 steps')
    : t('480p · 预览 · 8 步', '480p · Preview · 8 steps')
}

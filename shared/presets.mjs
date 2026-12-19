export const presetCategories = ['通用', '角色', '运镜', '动作', '光影', '风格', '声音']
export const presetLimit = 16000

export function presetEntry(source) {
  const name = typeof source?.name === 'string' ? source.name.trim() : ''
  if (!name || name.length > 48 || /[\r\n]/.test(name) || !presetCategories.includes(source.category))
    throw Error('请填写不超过 48 字的预设名称并选择分类')
  if (typeof source.text !== 'string' || !source.text.trim() || source.text.length > presetLimit)
    throw Error('预设内容需为 1 到 ' + presetLimit + ' 字')
  return { name, category: source.category, text: source.text.trim() }
}

/** @param {string} prompt @param {HTMLTextAreaElement | null} field */
export function presetTarget(prompt, field) {
  const start = field?.selectionStart ?? prompt.length
  return { prompt, start, end: field?.selectionEnd ?? start }
}

/** @param {string} value @param {string} text @param {import('../src/model').Overlay['preset']} target */
export function insertPreset(value, text, target, append = false) {
  if (!target || target.prompt !== value) throw Error('提示词已变化，请重新打开预设库')
  const { start, end } = target
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || end > value.length)
    throw Error('插入位置已变化，请重新选择')
  return append
    ? value + (value && !value.endsWith('\n') ? '\n' : '') + text
    : value.slice(0, start) + text + value.slice(end)
}

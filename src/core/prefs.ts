export const shortcuts = {
  play: ['Space', 'Воспроизведение'],
  open: ['Ctrl+O', 'Открыть файл'],
  save: ['Ctrl+S', 'Сохранить'],
  saveAs: ['Ctrl+Shift+S', 'Сохранить как'],
  undo: ['Ctrl+Z', 'Отменить'],
  redo: ['Ctrl+Y', 'Повторить'],
  copy: ['Ctrl+C', 'Копировать'],
  paste: ['Ctrl+V', 'Вставить'],
  cut: ['Ctrl+X', 'Вырезать'],
  all: ['Ctrl+A', 'Выделить всё'],
  duplicate: ['Ctrl+D', 'Дублировать'],
  export: ['Ctrl+E', 'Экспорт'],
  remove: ['Delete', 'Удалить'],
  quantize: ['Q', 'Квантовать'],
  loop: ['L', 'Цикл'],
  metronome: ['M', 'Метроном'],
  fullscreen: ['F11', 'Полный экран'],
  up: ['ArrowUp', 'На полтона выше'],
  down: ['ArrowDown', 'На полтона ниже'],
  left: ['ArrowLeft', 'Сдвинуть влево'],
  right: ['ArrowRight', 'Сдвинуть вправо'],
  octaveUp: ['Shift+ArrowUp', 'На октаву выше'],
  octaveDown: ['Shift+ArrowDown', 'На октаву ниже'],
  jumpLeft: ['Shift+ArrowLeft', 'На такт влево'],
  jumpRight: ['Shift+ArrowRight', 'На такт вправо'],
}
export type Action = keyof typeof shortcuts
export function chord(e: KeyboardEvent) {
  const key = e.code.replace(/^(Key|Digit)/, '')
  if (/^(Shift|Meta|Control|Alt)/.test(key)) return ''
  return (
    (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') +
    (e.altKey ? 'Alt+' : '') +
    (e.shiftKey ? 'Shift+' : '') +
    key
  )
}
export const defaultKeys = Object.fromEntries(
  Object.entries(shortcuts).map(([k, [v]]) => [k, v]),
) as Record<Action, string>
export const defaults = {
  theme: 'dark',
  device: 'auto',
  separation: 'htdemucs_6s',
  ramMb: 8192,
  vramMb: 4096,
  mono: false,
  reduced: false,
  keys: defaultKeys,
  performance: 'balanced',
  maxMB: 1024,
  leftHand: false,
  vertical: false,
  ghost: true,
  cache: true,
  left: 216,
  right: 244,
  showLeft: true,
  showRight: true,
}
export type Prefs = typeof defaults
export function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem('prefs') ?? '{}')
    return { ...defaults, ...saved, keys: { ...defaultKeys, ...saved.keys } }
  } catch {
    return defaults
  }
}

import { workspaceKey } from './team'
import { useContext, useState } from 'react'
import { Languages, PlayCircle, Layers, Settings2, ArrowRight } from 'lucide-react'
import { Studio } from './Nodes'
import { t, language, languageKey } from './language'
import { version } from '../package.json'
import './guide.css'

export function LanguageSwitch() {
  const { flush } = useContext(Studio)
  const [error, setError] = useState('')
  async function change() {
    try {
      await flush()
      localStorage.setItem(languageKey, language === 'en' ? 'zh' : 'en')
      location.reload()
    } catch {
      setError(t('保存失败，先导出工程包再重试', 'Save failed. Export a backup before retrying.'))
    }
  }
  return (
    <div className="guide-lang">
      <small>FrameIslet {version}</small>
      <button onClick={change}>
        <Languages />
        {language === 'en' ? '简体中文' : 'English · Beta'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
export function Guide({ demo }: { demo: () => void }) {
  const { graph, open } = useContext(Studio)
  const first = graph.nodes.find((n) => n.data.kind === 'generate')
  return (
    <section className="guide-start">
      <LanguageSwitch />
      <h3>{t('从参考图到定稿', 'From references to a final take')}</h3>
      <p>
        {t(
          '新建独立示例，试着给第一镜定稿，然后在时间线里裁切第二镜。样片已在本机备好，打开和编辑都不会提交生成。',
          'Create a two-shot practice board. Mark the first take as final, then trim the second in Timeline. Both clips are local. Editing sends no render requests.',
        )}
      </p>
      <button className="primary block" onClick={demo}>
        <PlayCircle />
        {t('新建双镜练习画布', 'Create practice board')}
      </button>
      {first && (
        <button className="guide-link" onClick={() => open({ type: 'context', id: first.id })}>
          <Layers />
          {t('查看本画布第一镜的真实输入', 'Inspect inputs on this board')}
          <ArrowRight />
        </button>
      )}
      <button className="guide-link" onClick={() => open({ type: 'settings' })}>
        <Settings2 />
        {t('连接模型并测试', 'Connect and test a model')}
        <ArrowRight />
      </button>
    </section>
  )
}
export function EnglishGuide() {
  return (
    <section className="guide-en">
      <h4>Move and edit</h4>
      <p>
        Press V to select or H to pan. Drag a source onto the canvas, then connect its right port to a
        generator. Press G to create a branch from a selection. Press L to lock positions. Hold Alt while
        dragging to skip snapping.
      </p>
      <h4>Create a reference image</h4>
      <p>
        Press I to add an image generator. Configure the separate image service in model settings. The first
        image is selected automatically. New versions stay in the gallery until you choose one.
      </p>
      <h4>Prepare a shot</h4>
      <p>
        Press Enter to edit a selected shot. Use @ to insert references. Check the assembled prompt before
        sending it. Labels such as 图1 and 音频1 match the model protocol. Generation sends the prompt and
        connected files to your configured endpoint.
      </p>
      <h4>Review the episode</h4>
      <p>
        Use Ctrl or Cmd + K to search, or open Review and filter shots. Preflight checks the inputs without
        submitting. Confirm only when ready. If a request is unconfirmed, check the server job ID before
        retrying.
      </p>
      <p>
        Mark a take as final to keep using it during new renders. Press E in Timeline to edit the current
        shot, then Esc to return. Export the project to back up its media, prompts and versions.
      </p>
      <p>English covers the main controls. Some secondary panels and server messages are still in Chinese.</p>
    </section>
  )
}
export function Welcome() {
  const { open } = useContext(Studio)
  const [hidden, dismiss] = useState(() => !!localStorage.getItem(workspaceKey('frameislet-intro')))
  const done = () => {
    dismiss(true)
    localStorage.setItem(workspaceKey('frameislet-intro'), '1')
  }
  if (hidden) return null
  return (
    <div className="welcome-tip">
      <button
        onClick={() => {
          done()
          open({ type: 'help' })
        }}
      >
        <PlayCircle />
        {t('新手练习 · English', 'Quick tour · 简体中文')}
      </button>
      <button aria-label={t('关闭初次引导', 'Dismiss welcome')} onClick={done}>
        ✕
      </button>
    </div>
  )
}

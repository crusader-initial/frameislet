import { useState } from 'react'
import { ImageConnection } from './ImageConnection'
import type { ImageSettings } from './imageSettings'
import { PlatformHub } from './PersonalVideos'
import type { Health } from './model'
import { t } from './language'

type VideoProps = {
  health?: Health
  connect: () => void
  busy?: string
  initialProtocol?: string
  initialProfileId?: string
}
type SettingsProps = VideoProps & {
  imageChanged?: (settings: ImageSettings) => void
  initialTab?: 'image' | 'video'
}
export function Settings({ imageChanged, initialTab = 'video', ...video }: SettingsProps) {
  const [tab, select] = useState(initialTab)
  const [imageOpened, visitImage] = useState(initialTab === 'image')
  const [opened, visit] = useState(initialTab === 'video')
  return (
    <>
      <div className="connection-tabs" role="group" aria-label={t('生成类型', 'Generation type')}>
        <button
          type="button"
          aria-pressed={tab === 'video'}
          onClick={() => {
            visit(true)
            select('video')
          }}
        >
          {t('视频平台', 'Video platforms')}
        </button>
        <button
          type="button"
          aria-pressed={tab === 'image'}
          onClick={() => {
            visitImage(true)
            select('image')
          }}
        >
          {t('图像服务', 'Image service')}
        </button>
      </div>
      <div className="platform-embed" hidden={tab !== 'video'}>
        {opened && (
          <PlatformHub
            canManage
            busy={!!video.busy}
            initialProtocol={video.initialProtocol}
            initialProfileId={video.initialProfileId}
            health={video.health}
            onChanged={video.connect}
            preferTeam
          />
        )}
      </div>
      {imageOpened && (
        <div hidden={tab !== 'image'}>
          <ImageConnection changed={imageChanged} />
        </div>
      )}
    </>
  )
}

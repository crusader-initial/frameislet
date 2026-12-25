import { profileLimits } from '../shared/profileLimits.mjs'
import type { Connection, Health, VideoLimits } from './model'
export function connectionLimits(c: Connection, health?: Health): VideoLimits {
  if (health?.connection?.revision === c.revision && health.connection.id === c.id && health.limits)
    return health.limits
  return profileLimits(c)
}

import { statfs } from 'node:fs/promises'

const GiB = 1024 ** 3

// Read the filesystem containing the data volume, including space used by
// other applications. Reserved blocks are free but unavailable to our UID.
export async function diskSpace(root, read = statfs) {
  const { blocks, bsize, bfree, bavail } = await read(root, { bigint: true })
  if (blocks <= 0n || bsize <= 0n || bfree < 0n || bfree > blocks || bavail > bfree)
    throw Error('磁盘统计不可用')
  const totalBytes = Number(blocks * bsize)
  const usedBytes = Number((blocks - bfree) * bsize)
  const availableBytes = Number((bavail > 0n ? bavail : 0n) * bsize)
  const level = availableBytes <= GiB ? 'critical' : availableBytes <= 5 * GiB ? 'low' : 'ok'
  return { totalBytes, usedBytes, availableBytes, level }
}

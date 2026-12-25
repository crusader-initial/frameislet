import type { Card, Graph, Asset, Run, Input, Media } from '../src/model'
import type { Edge } from '@xyflow/react'
export function uid(): string
export function node(id: string, x: number, y: number, data: Card['data']): Card
export function edge(source: string, target: string): Edge
export function generator(
  id: string,
  resultId: string,
  x: number,
  y: number,
  prompt?: string,
  ratio?: string,
): Card[]
export function template(
  item?: { files: string[]; prompt: string; title: string; ratio?: string },
  id?: string,
  name?: string,
): Graph
export function output(data: Card['data'], runs: Run[]): Run | undefined
export const EMPTY: '@empty'
export const ORIGINAL: '@original'
export function pinned(data: Card['data'], runs: Run[]): string | undefined
export function selectVersion(runId?: string): Pick<Card['data'], 'runId' | 'keepUntilNext'>
export const TAKE_NOTE_LIMIT: number
export function finalizeVersion(
  runId: string,
  finalized?: boolean,
): Pick<Card['data'], 'runId' | 'keepUntilNext' | 'finalized'>
export function reviewTake(
  data: Card['data'],
  id: string,
  patch: { note?: string; favorite?: boolean },
): Pick<Card['data'], 'takeNotes'>
export type ShotVersion = {
  id: string
  label: string
  asset: Asset
  run?: Run
  current: boolean
  pinned: boolean
  finalized?: boolean
  favorite?: boolean
  note?: string
}
export function shotVersions(data: Card['data'], runs: Run[], assets: Asset[]): ShotVersion[]
export function inputs(
  g: Graph,
  id: string,
  assets: Asset[],
  runs: Run[],
): { label: string; kind: Media | 'text'; source: string; title: string; text?: string; asset?: Asset }[]
export const resolutions: string[]
export function ltxBackgroundEnabled(imageCount: number, checked?: boolean): boolean
export function assemble(g: Graph, id: string, assets: Asset[], runs: Run[], protocol?: string): Input
export function check(input: Input, assets: Asset[], textOnly?: boolean, protocol?: string): string
export function fields(input: Input): Record<string, string>
export function fileKey(files: { kind: string }[]): string
export function canLink(g: Graph, source: string, target: string): boolean
export function validateGraph(g: Graph): void
export const ratios: string[]
export const paintSizes: string[]
export const paintPromptLimit: number
export const paintVersionLimit: number
export function detachedPaint(paint: NonNullable<Card['data']['paint']>): NonNullable<Card['data']['paint']>
export function checkPaintMedia(paint: Card['data']['paint'], available: Map<string, Media>): void
export const samples: Asset[]

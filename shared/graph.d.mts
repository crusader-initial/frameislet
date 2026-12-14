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
export function inputs(
  g: Graph,
  id: string,
  assets: Asset[],
  runs: Run[],
): { label: string; kind: Media | 'text'; source: string; title: string; text?: string; asset?: Asset }[]
export function assemble(g: Graph, id: string, assets: Asset[], runs: Run[]): Input
export function check(input: Input, assets: Asset[]): string
export function fields(input: Input): Record<string, string>
export function fileKey(files: { kind: string }[]): string
export function canLink(g: Graph, source: string, target: string): boolean
export function validateGraph(g: Graph): void
export const ratios: string[]
export const samples: Asset[]

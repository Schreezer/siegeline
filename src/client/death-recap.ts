import { TURRET, UNIT } from '../game/catalog.js'
import { HERO } from '../game/heroes.js'
import type { HeroKind, HurtEntry, TurretKind, UnitKind } from '../game/types.js'

export type RecapGroup = 'hero' | 'army' | 'turret' | 'neutral'
export interface RecapRow { label: string; amount: number; group: RecapGroup }

/** Turns a hero's death recap into readable rows; skills are named for the rival's hero. */
export function recapRows(recap: readonly HurtEntry[] | undefined, rivalKind: HeroKind | undefined): RecapRow[] {
  const rows: RecapRow[] = []
  for (const entry of recap ?? []) {
    const [type, detail] = entry.source.split(':')
    let row: RecapRow | null = null
    if (type === 'basic') row = { label: rivalKind ? `${HERO[rivalKind].name} · attacks` : 'Hero attacks', amount: entry.amount, group: 'hero' }
    else if (type === 'skill') {
      const skill = rivalKind ? HERO[rivalKind].skills[Number(detail) as 0 | 1 | 2 | 3] : undefined
      row = { label: skill ? skill.name : 'Hero skill', amount: entry.amount, group: 'hero' }
    } else if (type === 'unit' && detail in UNIT) row = { label: `${UNIT[detail as UnitKind].name}s`, amount: entry.amount, group: 'army' }
    else if (type === 'turret' && detail in TURRET) row = { label: `${TURRET[detail as TurretKind].name} turret`, amount: entry.amount, group: 'turret' }
    else if (type === 'bombard') row = { label: 'Bombard', amount: entry.amount, group: 'army' }
    else if (type === 'warden') row = { label: 'The Warden', amount: entry.amount, group: 'neutral' }
    if (row && row.amount > 0) rows.push(row)
  }
  return rows
}

/** "Slain by" line: whoever dealt the most. */
export function recapHeadline(rows: readonly RecapRow[], rivalKind: HeroKind | undefined) {
  const totals = new Map<RecapGroup, number>()
  for (const row of rows) totals.set(row.group, (totals.get(row.group) ?? 0) + row.amount)
  const top = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (!top) return 'You fell'
  if (top === 'hero') return `Slain by ${rivalKind ? HERO[rivalKind].name : 'the rival hero'}`
  if (top === 'turret') return 'Slain by a turret'
  if (top === 'neutral') return 'Slain by the Warden'
  return 'Slain by the rival army'
}

export function recapHtml(rows: readonly RecapRow[], rivalKind: HeroKind | undefined) {
  if (!rows.length) return ''
  const total = rows.reduce((sum, row) => sum + row.amount, 0)
  const escape = (value: string) => value.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
  return `<p class="recap-headline">${escape(recapHeadline(rows, rivalKind))}</p><ul>${rows.map(row => `<li class="recap-${row.group}"><span>${escape(row.label)}</span><i style="--share:${(row.amount / total * 100).toFixed(1)}%"></i><b>${row.amount}</b></li>`).join('')}</ul>`
}

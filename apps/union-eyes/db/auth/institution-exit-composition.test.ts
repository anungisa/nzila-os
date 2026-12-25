import { describe, expect, it } from 'vitest'
import {
  exitCatalogueColumns, isExactExitSourceFreezeTrigger, withoutExitSourceFreeze,
} from './institution-exit-composition'

const freeze = {
  relation: 'claims', name: 'zz_ue_exit_source_freeze', function_schema: 'public',
  function_name: 'ue_exit_source_freeze_write_guard', tgtype: 31, tgenabled: 'O', tgdeferrable: false,
  tginitdeferred: false, unconditional: true, columns: '', args: '', old_table: null, new_table: null,
}
describe('institution-exit contribution to separately owned relations', () => {
  it('admits only the exact source freeze', () => {
    expect(isExactExitSourceFreezeTrigger(freeze)).toBe(true)
    expect(withoutExitSourceFreeze([freeze], 'relation')).toEqual([])
  })
  it.each([
    ['renamed', { name: 'zz_ue_exit_source_freeze2' }],
    ['repointed', { function_name: 'other_guard' }],
    ['repointed schema', { function_schema: 'user_management' }],
    ['re-timed', { tgtype: 29 }],
    ['disabled', { tgenabled: 'D' }],
    ['replica-only', { tgenabled: 'R' }],
    ['deferrable', { tgdeferrable: true }],
    ['initially deferred', { tginitdeferred: true }],
    ['conditional', { unconditional: false }],
    ['column-limited', { columns: '3' }],
    ['with arguments', { args: '61' }],
    ['with a transition table', { new_table: 'n' }],
  ])('leaves a %s trigger visible to the owning inspector', (_name, change) => {
    const altered = { ...freeze, ...change }
    expect(withoutExitSourceFreeze([altered], 'relation')).toEqual([altered])
  })
  it.each(['tgtype', 'tgenabled', 'tgdeferrable', 'tginitdeferred', 'unconditional', 'columns', 'args', 'old_table', 'new_table', 'function_schema'])(
    'refuses a catalogue row that does not report %s', key => {
      const row: Record<string, unknown> = { ...freeze }
      delete row[key]
      expect(isExactExitSourceFreezeTrigger(row)).toBe(false)
    })
  it('absorbs one freeze per relation and leaves duplicates and foreign triggers visible', () => {
    const foreign = { ...freeze, name: 'foreign' }
    expect(withoutExitSourceFreeze([freeze, freeze, foreign], 'relation')).toEqual([freeze, foreign])
    expect(withoutExitSourceFreeze([freeze, { ...freeze, relation: 'members' }], 'relation')).toEqual([])
  })
  it('expects custodian reads only when source installs the whole exit programme', () => {
    const exit = ['programmes', 'lifecycle_events', 'source_freezes', 'closure_capabilities'].map(name => ({ name: 'ue_tenant_exit_' + name }))
    const claims = { name: 'claims', columns: [{ name: 'claim_id' }, { name: 'organization_id' }] }
    expect(exitCatalogueColumns([claims])).toBeUndefined()
    expect(exitCatalogueColumns([claims, ...exit.slice(1)])).toBeUndefined()
    expect(exitCatalogueColumns([claims, ...exit])?.('claims')).toEqual(['claim_id', 'organization_id'])
    expect(() => exitCatalogueColumns([claims, ...exit])?.('absent')).toThrow('UE_EXIT_COMPOSITION_SOURCE_COLUMNS_REQUIRED')
  })
})

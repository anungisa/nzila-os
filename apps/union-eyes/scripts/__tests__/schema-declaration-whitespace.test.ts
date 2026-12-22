import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scanAdditionalDeclarationFiles } from '../schema-duplicate-table-scan'

function declarations(source: string) {
  const directory = mkdtempSync(join(tmpdir(), 'ue-schema-declaration-'))
  try {
    const file = join(directory, 'schema.ts')
    writeFileSync(file, source)
    return scanAdditionalDeclarationFiles([file])
  } finally { rmSync(directory, { recursive: true }) }
}

describe('schema declaration census whitespace and code boundary', () => {
  it('accounts for the six actual compact custody, retention and institutional lifecycle declarations', () => {
    const files = ['document-copy-custody-schema.ts', 'retention-primary-disposition-schema.ts', 'institution-exit-lifecycle-schema.ts']
      .map(file => resolve(__dirname, '../../db/schema', file))
    expect([...scanAdditionalDeclarationFiles(files).keys()].sort()).toEqual([
      'public.ue_document_copy_bindings',
      'public.ue_document_copy_custody',
      'public.ue_retention_primary_dispositions',
      'public.ue_tenant_exit_closure_capabilities',
      'public.ue_tenant_exit_lifecycle_events',
      'public.ue_tenant_exit_source_freezes',
    ])
  })

  it.each([' = ', '=', '\n=\n'])('finds actual default and qualified declarations with %j assignment trivia', trivia => {
    const rows = declarations(`export const scope${trivia}pgSchema('owned');
export const publicRecord${trivia}pgTable('public_record', {
 id: uuid('id').primaryKey(),
});
export const scopedRecord${trivia}scope.table('scoped_record', {
 ownerId: text('owner_id').notNull(),
});`)
    expect([...rows.keys()].sort()).toEqual(['owned.scoped_record', 'public.public_record'])
    expect(rows.get('public.public_record')?.[0]).toMatchObject({ exportName: 'publicRecord', schema: 'public', columns: [{ name: 'id', typeFn: 'uuid', primaryKey: true }] })
    expect(rows.get('owned.scoped_record')?.[0]).toMatchObject({ exportName: 'scopedRecord', schema: 'owned', columns: [{ name: 'owner_id', typeFn: 'text', notNull: true }] })
  })

  it.each([' = ', '='])('retains multiple real declarations on the same line with %j assignment trivia', trivia => {
    const rows = declarations(`export const first${trivia}pgTable('first', {}); export const second${trivia}pgTable('second', {}); export const scope${trivia}pgSchema('owned'); export const scoped${trivia}scope.table('scoped', {});`)
    expect([...rows.keys()].sort()).toEqual(['owned.scoped', 'public.first', 'public.second'])
  })

  it('ignores comment and multiline string/template examples, including nested template expressions', () => {
    const rows = declarations([
      '// export const linePhantom=pgTable(\'line_phantom\', { id: uuid(\'id\') });',
      '/*',
      "export const blockPhantom=pgTable('block_phantom', { id: uuid('id') });",
      "export const fakeScope=pgSchema('fake');",
      '*/',
      'const quoted = "// export const quotedPhantom=pgTable(\'quoted_phantom\', {})";',
      'const example = `',
      "export const templatePhantom=pgTable('template_phantom', { id: uuid('id') });",
      '${`nested',
      "export const nestedPhantom=pgTable('nested_phantom', { id: uuid('id') });",
      '`}',
      '`;',
      "export const actual=pgTable('actual', {",
      " id: text('id').default('/* not a comment */'),",
      '});',
    ].join('\n'))
    expect([...rows.keys()]).toEqual(['public.actual'])
    expect(rows.get('public.actual')?.[0].columns).toMatchObject([{ name: 'id', hasDefault: true }])
  })
})

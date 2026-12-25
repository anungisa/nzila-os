import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { VIEW_CATALOG_QUERY } from './union-eyes-view-catalog.mjs'

const require = createRequire(new URL('../../../apps/union-eyes/package.json', import.meta.url))
const { loadModule, parse } = require('libpg-query')
await loadModule()
const tree = await parse(VIEW_CATALOG_QUERY)
const names = value => value.map(item => item.String.sval)
function nodes(value, key, found = []) {
  if (Array.isArray(value)) for (const item of value) nodes(item, key, found)
  else if (value && typeof value === 'object') {
    if (value[key]) found.push(value[key])
    for (const item of Object.values(value)) nodes(item, key, found)
  }
  return found
}

test('view observation is one read-only catalog statement covering both view kinds and canonical schemas', () => {
  assert.equal(tree.stmts.length, 1)
  assert.deepEqual(Object.keys(tree.stmts[0].stmt), ['SelectStmt'])
  const query = tree.stmts[0].stmt.SelectStmt
  assert.equal(query.intoClause, undefined)
  assert.equal(query.withClause, undefined)
  assert.equal(query.op, 'SETOP_NONE')
  assert.deepEqual(nodes(query, 'RangeVar').map(row => `${row.schemaname}.${row.relname}`).sort(),
    ['pg_catalog.pg_attribute', 'pg_catalog.pg_class', 'pg_catalog.pg_namespace'])
  assert.equal(query.whereClause.BoolExpr.boolop, 'AND_EXPR')
  const selections = query.whereClause.BoolExpr.args.map(({ A_Expr: row }) => {
    assert.equal(row.kind, 'AEXPR_IN'); assert.deepEqual(names(row.name), ['='])
    return [names(row.lexpr.ColumnRef.fields).join('.'), row.rexpr.List.items.map(item => item.A_Const.sval.sval)]
  })
  assert.deepEqual(selections, [['n.nspname', ['public', 'user_management']], ['c.relkind', ['v', 'm']]])
  const routines = [...new Set(nodes(query, 'FuncCall').map(call => names(call.funcname).join('.')))].sort()
  assert.deepEqual(routines, ['pg_catalog.format_type', 'pg_catalog.jsonb_agg', 'pg_catalog.jsonb_build_object',
    'pg_catalog.pg_get_viewdef', 'pg_catalog.unnest'])
})

test('view observation binds literal definition, all security options and ordered column facets', () => {
  const objects = nodes(tree, 'FuncCall').filter(call => names(call.funcname).join('.') === 'pg_catalog.jsonb_build_object')
  assert.equal(objects.length, 2)
  const keys = call => call.args.filter((_, index) => index % 2 === 0).map(item => item.A_Const.sval.sval)
  assert.deepEqual(keys(objects[0]), ['kind', 'definition', 'options', 'columns'])
  assert.deepEqual(keys(objects[1]), ['position', 'name', 'type', 'notnull', 'identity', 'generated', 'acl', 'collation'])
  const definition = nodes(tree, 'FuncCall').find(call => names(call.funcname).join('.') === 'pg_catalog.pg_get_viewdef')
  assert.deepEqual(names(definition.args[0].ColumnRef.fields), ['c', 'oid'])
  assert.equal(definition.args[1].A_Const.boolval.boolval, true)
  const aggregates = nodes(tree, 'FuncCall').filter(call => names(call.funcname).join('.') === 'pg_catalog.jsonb_agg')
  assert.equal(aggregates.length, 2)
  assert.deepEqual(names(aggregates[0].agg_order[0].SortBy.node.CollateClause.collname), ['pg_catalog', 'C'])
  assert.deepEqual(names(aggregates[1].agg_order[0].SortBy.node.ColumnRef.fields), ['a', 'attnum'])
  const unnest = nodes(tree, 'FuncCall').find(call => names(call.funcname).join('.') === 'pg_catalog.unnest')
  assert.deepEqual(names(unnest.args[0].ColumnRef.fields), ['c', 'reloptions'])
})

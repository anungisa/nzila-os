import { assessCatalogAdmission } from './catalog-admission-core.mjs'

/**
 * Current-contract admission. The shared assessor is pinned as published source
 * for the historical protocol and refuses every readable view, so the exception
 * lives here: a view the current contract declares, holding exactly its declared
 * privileges, is taken as admitted. Anything else about it still reaches the
 * assessor and is refused. A separate companion proves its definition and owner.
 */
export function assessCurrentCatalogAdmission(contract, snapshots, environment) {
  const declared = new Map((contract?.payload?.approvedViews ?? []).map((view) => [`${view.schema}.${view.table}`, view]))
  const same = (actual, expected) => JSON.stringify([...(actual ?? [])].sort()) === JSON.stringify([...expected].sort())
  const admitted = (relation) => {
    const view = relation.relkind === 'v' && declared.get(`${relation.schema_name}.${relation.table_name}`)
    return Boolean(view) && same(relation.runtime, view.runtime) && same(relation.system, view.system)
  }
  const relations = snapshots?.relations
  return assessCatalogAdmission(contract, Array.isArray(relations)
    ? { ...snapshots, relations: relations.filter((relation) => !admitted(relation)) } : snapshots, environment)
}

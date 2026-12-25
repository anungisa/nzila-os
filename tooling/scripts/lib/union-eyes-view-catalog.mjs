/** Fixed, read-only view facets shared by source construction and admission.
 * Ordinary and materialized views are both visible; a table-only census cannot
 * prove absence or bind the query, security options and ordered projection. */
export const VIEW_CATALOG_QUERY = `SELECT 'view' AS kind,n.nspname||'.'||c.relname AS id,
  pg_catalog.jsonb_build_object('kind',c.relkind,'definition',pg_catalog.pg_get_viewdef(c.oid,true),
    'options',coalesce((SELECT pg_catalog.jsonb_agg(value ORDER BY value COLLATE pg_catalog."C")
      FROM pg_catalog.unnest(c.reloptions) AS source_options(value)),'[]'::pg_catalog.jsonb),
    'columns',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'position',a.attnum,'name',a.attname,'type',pg_catalog.format_type(a.atttypid,a.atttypmod),
      'notnull',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,'acl',a.attacl::pg_catalog.text,
      'collation',CASE WHEN a.attcollation=0 THEN NULL ELSE a.attcollation::pg_catalog.regcollation::pg_catalog.text END)
      ORDER BY a.attnum)
      FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'[]'::pg_catalog.jsonb)) AS definition
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','user_management') AND c.relkind IN ('v','m')
  ORDER BY n.nspname COLLATE pg_catalog."C",c.relname COLLATE pg_catalog."C"`

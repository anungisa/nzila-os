export const ORIGINAL_CATALOGUE_FILE_SHA256:string
export const ORIGINAL_CATALOGUE_OBJECTS_SHA256:string
export const ORIGINAL_PHYSICAL_SCOPE_SHA256:string
export const ORIGINAL_PHYSICAL_IDENTITIES_SHA256:string
export const ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256:string
export function originalPhysicalPredecessorScope(catalogue:unknown):string[]
export function assertOriginalPhysicalGeometryIdentity(scope:readonly string[],tables:readonly {schema:string;table:string;kind:string}[]):{totalTables:number;originalPublicTables:number;originalAuthTables:number}
export function assertOriginalPhysicalSourceReceipt(receipt:Record<string,unknown>,geometry:{scope:string[];tables:{schema:string;table:string;kind:string}[];querySha256:string;construction?:{schema?:unknown;archivedCatalogSha256?:unknown;originalPhysicalScopeSha256?:unknown;originalPhysicalIdentitiesSha256?:unknown;originalPhysicalTables?:unknown}}):{totalTables:number;originalPublicTables:number;originalAuthTables:number}

/**
 * CRUD collection route for trainingPrograms
 */
import { crudRoutes, queryIdMutations, type CrudOptions } from '@/lib/api/crud-factory';
import { trainingPrograms } from '@/db/schema';

export const dynamic = 'force-dynamic';

const programCrudOptions: CrudOptions & { itemRoute?: false } = {
  table: trainingPrograms,
  pk: 'id',
  tags: ["Scheduling"],
  orgScoped: true,
  readRole: 'member',
  writeRole: 'officer',
  // The program's content. CLC approval is an accreditation fact and is not set through this generic route.
  writableFields: ['programName', 'programDescription', 'programDuration', 'requiredCourses', 'electiveCourses', 'minimumRequiredCourses', 'minimumElectiveCourses', 'providesCertification', 'certificationName', 'isActive', 'notes'],
};

// `table` is re-stated as a direct property (not just spread) on both calls below so the
// frontend response-shape census (which reads a `crudRoutes({ table, ... })` call's own
// literal, not an indirection through a shared variable) can still resolve the row shape.
const { GET, POST } = crudRoutes({ ...programCrudOptions, table: trainingPrograms });
// No [id]/route.ts exists for programs; the admin screens submit edits with `?id=` on
// this collection URL instead, so the item-mode handler (same options, same authorization) is
// exposed here rather than under a path segment. A program that is no longer offered is made
// inactive (`isActive`), never deleted: enrolments and certificates refer to it.
const { PATCH } = queryIdMutations(crudRoutes({ ...programCrudOptions, table: trainingPrograms, itemRoute: true }));
export { GET, POST, PATCH };

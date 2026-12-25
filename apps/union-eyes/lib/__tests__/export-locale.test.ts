import { describe, expect, it } from 'vitest';
import { localizedExportColumns, exportEnum } from '../export-locale';
import { generateCSV } from '../csv-export';
import { ORGANIZATION_TYPES } from '@/types/organization';

describe('locale-specific roster CSV content', () => {
  it('translates every canonical organization type and status', () => {
    for (const type of ORGANIZATION_TYPES) expect(exportEnum(type, 'fr-CA')).not.toBe(type);
    for (const status of ['active', 'inactive', 'suspended', 'archived']) expect(exportEnum(status, 'fr-CA')).not.toBe(status);
  });
  it('preserves unknown codes, ISO dates, numeric facts and user text including formula escaping', () => {
    const columns = localizedExportColumns<{ name: string; role: string; date: string; seniority: number }>([
      { header: 'Name', accessor: row => row.name }, { header: 'Role', accessor: row => row.role },
      { header: 'Hire date', accessor: row => row.date }, { header: 'Seniority', accessor: row => row.seniority },
    ], 'fr-CA');
    expect(generateCSV([{ name: '=user input', role: 'custom_role', date: '2026-12-16', seniority: 12.5 }], columns)).toBe("Nom,Rôle,Date d’embauche,Ancienneté\n'=user input,custom_role,2026-12-16,12.5");
  });
});

/** What the retention data classes (lib/retention/data-classes.ts) are called, and whether the product can dispose of them. No server module. */
export const DATA_CLASS_WORDS: Readonly<Record<string, readonly [en: string, fr: string]>> = {
  import_held_source: ['Sources of held import records', 'Sources des fiches d’importation retenues'],
  inbound_payload: ['Original messages from connected systems', 'Messages d’origine des systèmes connectés'],
  member_record: ['Member and membership records', 'Fiches de membres et d’adhésion'],
  case_file: ['Case files, deadlines and decisions', 'Dossiers, échéances et décisions'],
  document: ['Documents and their versions', 'Documents et leurs versions'],
  communication: ['Messages, notices and their delivery', 'Messages, avis et leur livraison'],
  audit_log: ['The audit log', 'Le journal d’audit'],
  financial_record: ['Financial records', 'Documents financiers'],
}
export const dataClassName = (id: string, french: boolean): string => DATA_CLASS_WORDS[id]?.[french ? 1 : 0] ?? (french ? 'Autre classe' : 'Another class')

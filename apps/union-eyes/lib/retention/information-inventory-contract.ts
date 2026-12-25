import { z } from 'zod'
import { DATA_CLASSES } from './data-classes'
export const INFORMATION_INVENTORY_KEY = 'information-inventory'
const knownClass = z.string().refine(value => DATA_CLASSES.some(entry => entry.id === value), 'Unknown governed data class')
export const informationInventorySchema = z.object({
  schema: z.literal('ue.information-inventory.v1'),
  organizationId: z.uuid(),
  basis: z.string().trim().min(10).max(1000),
  /** An explicitly named accountable controller, not inferred from storage geometry. */
  controllerReference: z.string().trim().min(3).max(200),
  classes: z.array(z.object({
    dataClass: knownClass,
    purposes: z.array(z.string().trim().min(3).max(200)).min(1).max(20),
    retentionBasis: z.string().trim().min(10).max(1000),
    copies: z.array(z.object({
      copyId: z.uuid(),
      systemId: z.string().regex(/^[a-z][a-z0-9-]{2,99}$/),
      /** Opaque catalogue reference only; never a credentialed URL or signed query. */
      locatorReference: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.\/-]{0,199}$/),
      kind: z.enum(['primary', 'backup', 'search', 'provider', 'export']),
      classification: z.enum(['ordinary', 'confidential', 'restricted']),
      custody: z.enum(['institution', 'processor', 'recipient']),
      obligationReference: z.string().trim().min(3).max(200),
      evidenceReference: z.string().trim().min(3).max(200),
      evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
    }).strict()).min(1).max(32),
  }).strict()).min(1).max(DATA_CLASSES.length),
}).strict().superRefine((inventory, context) => {
  const classes = inventory.classes.map(entry => entry.dataClass)
  if (new Set(classes).size !== classes.length || DATA_CLASSES.some(entry => !classes.includes(entry.id)))
    context.addIssue({ code: 'custom', path: ['classes'], message: 'Every product data class must be explicitly inventoried once; missing coverage is not zero.' })
  const ids = inventory.classes.flatMap(entry => entry.copies.map(copy => copy.copyId))
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', path: ['classes'], message: 'Copy identities must be unique across the inventory.' })
  for (const [index, entry] of inventory.classes.entries()) {
    if (entry.copies.filter(copy => copy.kind === 'primary').length !== 1)
      context.addIssue({ code: 'custom', path: ['classes', index, 'copies'], message: 'Each class requires exactly one accountable primary copy.' })
    if (new Set(entry.purposes).size !== entry.purposes.length)
      context.addIssue({ code: 'custom', path: ['classes', index, 'purposes'], message: 'Purposes must be unique.' })
  }
})
export type InformationInventory = z.infer<typeof informationInventorySchema>

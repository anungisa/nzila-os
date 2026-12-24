'use client'
/**
 * The organization's representation protocol: who represents members and what stewards may do. Saving proposes a version; the approved one
 * stays in force until a different administrator approves the version they read here.
 */
import { useCallback, useState } from 'react'
import { z } from 'zod'
import { useLocale } from 'next-intl'
import { field } from '@/lib/governance/authority-client'
import { PROTOCOL_PRESETS, type RepresentativeType, type StewardPermissions } from '@/lib/representation/protocol-types'
import { Action, Area, Check, Field, Form, Select, useProcedureWords } from '@/components/procedure/controls'
import { screenRequest, sending, useConfirmedChange } from '@/components/procedure/confirmed-change'

const URL = '/api/admin/representation-protocol'
const Protocol = z.object({
  primaryRepresentative: z.enum(['steward', 'lro', 'national_rep', 'officer']),
  stewardPermissions: z.object({ canFileGrievance: z.boolean(), canRepresent: z.boolean(), canBeAssigned: z.boolean(), canContactEmployer: z.boolean(), canEscalate: z.boolean() }),
  representativeLabel: z.string(), stewardLabel: z.string(), minimumFilingRole: z.string(), minimumRepresentationRole: z.string(), notes: z.string().optional(),
})
type Protocol = z.infer<typeof Protocol>
const State = z.object({
  protocol: Protocol,
  execution: z.object({ status: z.enum(['approved', 'pending_approval', 'legacy_unapproved', 'missing', 'invalid']), executable: z.boolean() }),
  versions: z.object({
    current: z.object({ versionId: z.string(), version: z.number(), approvedBy: z.string().nullable(), approvedAt: z.string().nullable() }).nullable(),
    pending: z.array(z.object({ versionId: z.string(), version: z.number(), configuredBy: z.string(), configuredAt: z.string(), protocol: Protocol })),
  }),
})
type State = z.infer<typeof State>
const Saved = z.object({ version: z.object({ versionId: z.string() }) })
type Words = readonly [en: string, fr: string]
const REPRESENTATIVES: Record<RepresentativeType, Words> = {
  steward: ['Stewards', 'Les délégués syndicaux'], lro: ['Labour relations officers', 'Les agents de relations de travail'],
  national_rep: ['National representatives', 'Les conseillers nationaux'], officer: ['Union officers', 'Les dirigeants syndicaux'],
}
const PERMISSIONS: Record<keyof StewardPermissions, Words> = {
  canFileGrievance: ['File a grievance', 'Déposer un grief'], canRepresent: ['Represent a member at a hearing or meeting', 'Représenter un membre à une audience ou à une rencontre'],
  canBeAssigned: ['Be assigned cases', 'Se voir attribuer des dossiers'], canContactEmployer: ['Contact the employer for the union', 'Communiquer avec l’employeur au nom du syndicat'],
  canEscalate: ['Move a case to the next step without an officer', 'Faire passer un dossier à l’étape suivante sans dirigeant'],
}
const ROLES: Record<string, Words> = {
  member: ['Member', 'Membre'], steward: ['Steward', 'Délégué syndical'], chief_steward: ['Chief steward', 'Délégué syndical en chef'],
  officer: ['Officer', 'Dirigeant'], national_officer: ['National officer', 'Dirigeant national'],
}
const permissions = Object.keys(PERMISSIONS) as Array<keyof StewardPermissions>

function Terms({ of }: { of: Protocol }) {
  const t = useProcedureWords()
  const role = (code: string) => (ROLES[code] ? t(ROLES[code][0], ROLES[code][1]) : t('Another role', 'Autre rôle'))
  const allowed = permissions.filter((name) => of.stewardPermissions[name])
  return (
    <dl className="space-y-2 text-sm">
      <div><dt className="font-medium">{t('Members are represented by', 'Les membres sont représentés par')}</dt><dd>{t(REPRESENTATIVES[of.primaryRepresentative][0], REPRESENTATIVES[of.primaryRepresentative][1])} ({of.representativeLabel})</dd></div>
      <div>
        <dt className="font-medium">{t('Stewards may', 'Les délégués peuvent')} ({of.stewardLabel})</dt>
        <dd>{allowed.length ? <ul className="list-disc pl-5">{allowed.map((name) => <li key={name}>{t(PERMISSIONS[name][0], PERMISSIONS[name][1])}</li>)}</ul> : t('None of the acts listed below', 'Aucun des actes énumérés ci-dessous')}</dd>
      </div>
      <div><dt className="font-medium">{t('Least role to file a grievance', 'Rôle minimal pour déposer un grief')}</dt><dd>{role(of.minimumFilingRole)}</dd></div>
      <div><dt className="font-medium">{t('Least role to represent', 'Rôle minimal pour représenter')}</dt><dd>{role(of.minimumRepresentationRole)}</dd></div>
      {of.notes && <div><dt className="font-medium">{t('Notes', 'Notes')}</dt><dd className="whitespace-pre-line">{of.notes}</dd></div>}
    </dl>
  )
}

export function RepresentationProtocolConsole({ userId }: { userId: string }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const read = useCallback(async () => State.parse(await screenRequest(URL)), [])
  const { value: state, busy, saved, change, feedback } = useConfirmedChange(read)
  const [start, setStart] = useState<RepresentativeType | null>(null)
  if (!state) return feedback
  const latest = state.versions.pending.at(-1) ?? null
  const inForce = state.execution.status === 'approved'
  // The form starts from the newest wording: what awaits approval, else what is in force, else the chosen model.
  const base: Protocol = start ? PROTOCOL_PRESETS[start] : latest?.protocol ?? state.protocol
  const roles = (current: string) => [...Object.keys(ROLES), ...(ROLES[current] ? [] : [current])].map((code) => <option key={code} value={code}>{ROLES[code] ? t(ROLES[code][0], ROLES[code][1]) : code}</option>)
  const when = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  return (
    <div className="space-y-6">
      {feedback}
      <section aria-labelledby="in-force" className="space-y-3 rounded border p-4">
        <h2 id="in-force" className="font-semibold">{t('In force', 'En vigueur')}</h2>
        {inForce ? (
          <>
            <Terms of={state.protocol} />
            {state.versions.current?.approvedAt && <p className="text-sm">{t('Version', 'Version')} {state.versions.current.version}, {t('approved on', 'approuvée le')} {when(state.versions.current.approvedAt)}</p>}
          </>
        ) : (
          <p className="text-sm">{t('No protocol is approved. Until one is, cases cannot be assigned, filed or escalated under it.', 'Aucun protocole n’est approuvé. D’ici là, aucun dossier ne peut être attribué, déposé ou porté à l’étape suivante en vertu d’un protocole.')}</p>
        )}
        {state.execution.status === 'legacy_unapproved' && !latest && (
          <div className="space-y-2">
            <p className="text-sm">{t('An earlier protocol is on file without a record of who approved it.', 'Un protocole antérieur est au dossier, sans trace de son approbation.')}</p>
            <Terms of={state.protocol} />
            <Action disabled={busy} onClick={() => void change(async () => {
              await screenRequest(URL, sending('POST', { action: 'submit_legacy' }))
              return (after: State) => after.execution.status === 'pending_approval'
            })}>{t('Submit it for approval', 'Le soumettre pour approbation')}</Action>
          </div>
        )}
      </section>
      {(latest || state.execution.status === 'pending_approval') && (
        <section aria-labelledby="pending" className="space-y-3 rounded border p-4" data-testid="pending-protocol">
          <h2 id="pending" className="font-semibold">{t('Awaiting approval', 'En attente d’approbation')}{latest ? ` (${t('version', 'version')} ${latest.version})` : ''}</h2>
          <Terms of={latest?.protocol ?? state.protocol} />
          {latest && <p className="text-sm">{t('Proposed by', 'Proposée par')} {latest.configuredBy === userId ? t('you', 'vous') : latest.configuredBy}, {when(latest.configuredAt)}</p>}
          {latest?.configuredBy === userId ? (
            <p className="text-sm">{t('Another administrator must approve the version you proposed.', 'Un autre administrateur doit approuver la version que vous avez proposée.')}</p>
          ) : (
            <Action disabled={busy} onClick={() => void change(async () => {
              await screenRequest(URL, sending('POST', { action: 'approve', ...(latest ? { versionId: latest.versionId } : {}) }))
              return (after: State) => after.execution.executable && (!latest || after.versions.current?.versionId === latest.versionId)
            }, t('The protocol is approved and in force.', 'Le protocole est approuvé et en vigueur.'))}>{t('Approve this version', 'Approuver cette version')}</Action>
          )}
        </section>
      )}
      <section aria-labelledby="propose" className="space-y-3 rounded border p-4">
        <h2 id="propose" className="font-semibold">{t('Propose a version', 'Proposer une version')}</h2>
        <p className="text-sm">{t('What is in force does not change until another administrator approves the new version.', 'Ce qui est en vigueur ne change pas tant qu’un autre administrateur n’a pas approuvé la nouvelle version.')}</p>
        <Select label={t('Start from a model (optional)', 'Partir d’un modèle (facultatif)')} name="model" value={start ?? ''} onChange={(value) => setStart((value || null) as RepresentativeType | null)}>
          {(Object.keys(REPRESENTATIVES) as RepresentativeType[]).map((code) => <option key={code} value={code}>{t(REPRESENTATIVES[code][0], REPRESENTATIVES[code][1])}</option>)}
        </Select>
        <Form key={`${saved}:${start ?? ''}`} busy={busy} onSubmit={(form) => void change(async () => {
          const notes = field(form, 'notes')
          const protocol = {
            version: 1, primaryRepresentative: field(form, 'primaryRepresentative'),
            stewardPermissions: Object.fromEntries(permissions.map((name) => [name, form.has(name)])),
            representativeLabel: field(form, 'representativeLabel'), stewardLabel: field(form, 'stewardLabel'),
            minimumFilingRole: field(form, 'minimumFilingRole'), minimumRepresentationRole: field(form, 'minimumRepresentationRole'), ...(notes ? { notes } : {}),
          }
          const { version } = Saved.parse(await screenRequest(URL, sending('PUT', { protocol })))
          return (after: State) => after.versions.pending.some((row) => row.versionId === version.versionId)
        }, t('The version is saved and awaits approval by another administrator.', 'La version est enregistrée et attend l’approbation d’un autre administrateur.'))}>
          <Select label={t('Who represents members', 'Qui représente les membres')} name="primaryRepresentative" required defaultValue={base.primaryRepresentative}>
            {(Object.keys(REPRESENTATIVES) as RepresentativeType[]).map((code) => <option key={code} value={code}>{t(REPRESENTATIVES[code][0], REPRESENTATIVES[code][1])}</option>)}
          </Select>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t('Stewards may', 'Les délégués peuvent')}</legend>
            {permissions.map((name) => <Check key={name} name={name} checked={base.stewardPermissions[name]} label={t(PERMISSIONS[name][0], PERMISSIONS[name][1])} />)}
          </fieldset>
          <div className="grid gap-3 md:grid-cols-2">
            <Select label={t('Least role to file a grievance', 'Rôle minimal pour déposer un grief')} name="minimumFilingRole" required defaultValue={base.minimumFilingRole}>{roles(base.minimumFilingRole)}</Select>
            <Select label={t('Least role to represent', 'Rôle minimal pour représenter')} name="minimumRepresentationRole" required defaultValue={base.minimumRepresentationRole}>{roles(base.minimumRepresentationRole)}</Select>
            <Field label={t('What representatives are called here', 'Titre des représentants ici')} name="representativeLabel" value={base.representativeLabel} required maxLength={100} />
            <Field label={t('What stewards are called here', 'Titre des délégués ici')} name="stewardLabel" value={base.stewardLabel} required maxLength={100} />
          </div>
          <Area label={t('Notes (optional)', 'Notes (facultatif)')} name="notes" value={start ? '' : base.notes ?? ''} />
          <Action type="submit" disabled={busy}>{t('Save for approval', 'Enregistrer pour approbation')}</Action>
        </Form>
      </section>
    </div>
  )
}

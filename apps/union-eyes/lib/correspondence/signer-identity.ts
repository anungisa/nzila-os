/**
 * The name and the titles a person may sign letters under.
 *
 * A stored signature is what signs official correspondence, so it may not state a name or an office the organization has not recorded for
 * that person: the name is the one on their membership, and a title is either the position recorded there or the office they hold now.
 */
import { and, eq } from 'drizzle-orm';
import { organizationMembers, userSignatures } from '@/db/schema';
import { ApiError } from '@/lib/api/errors';
import { withRLSContext } from '@/lib/db/with-rls-context';

export interface SignerActor {
  organizationId: string;
  userId: string;
  /** The role the person can exercise now: an office that is suspended or ended is not one. */
  role: string | null | undefined;
}

export interface SignerIdentity {
  name: string;
  titles: string[];
}

/** How each office may be written on a signature, in both languages. */
const OFFICE_TITLES: Readonly<Record<string, readonly string[]>> = {
  president: ['President', 'Président', 'Présidente'],
  vice_president: ['Vice-president', 'Vice-président', 'Vice-présidente'],
  secretary_treasurer: ['Secretary-treasurer', 'Secrétaire-trésorier', 'Secrétaire-trésorière'],
  national_officer: ['National officer', 'Dirigeant national', 'Dirigeante nationale'],
  officer: ['Union officer', 'Dirigeant syndical', 'Dirigeante syndicale'],
  admin: ['Administrator', 'Administrateur', 'Administratrice'],
  clc_executive: ['CLC executive', 'Exécutif du CTC'],
  fed_executive: ['Federation executive', 'Exécutif de la fédération'],
};

/** The same words, however they were capitalized or spaced. */
const plain = (value: string): string => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr-CA');

export async function readSignerIdentity(actor: SignerActor): Promise<SignerIdentity | null> {
  const [member] = await withRLSContext({ organizationId: actor.organizationId, userId: actor.userId }, (tx) =>
    tx
      .select({ name: organizationMembers.name, position: organizationMembers.position })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, actor.organizationId), eq(organizationMembers.userId, actor.userId), eq(organizationMembers.status, 'active')))
      .limit(1),
  );
  const name = member?.name.trim();
  if (!name) return null;
  const position = member?.position?.trim();
  return { name, titles: [...new Set([...(position ? [position] : []), ...(OFFICE_TITLES[actor.role ?? ''] ?? [])])] };
}

/** Whether a signature states only what is on record for its signer. */
export function statesTheRecord(identity: SignerIdentity | null, signature: { displayName: string; displayTitle?: string | null }): boolean {
  if (!identity || plain(signature.displayName) !== plain(identity.name)) return false;
  const title = signature.displayTitle ? plain(signature.displayTitle) : '';
  return title === '' || identity.titles.some((known) => plain(known) === title);
}

export const SIGNER_NOT_ON_RECORD = 'A signature carries your name as it is recorded on your membership, and a title you hold. Ask an administrator to correct your record.';
export const SIGNATURE_OUTDATED = 'This signature states a name or a title that is no longer on your record. Create a new one.';

/** Refuses a stored signature whose name or title is no longer on record. A signature that is not the caller's own is left to the signing service. */
export async function requireSignatureOnRecord(actor: SignerActor, signatureId: string): Promise<void> {
  const [signature] = await withRLSContext({ organizationId: actor.organizationId, userId: actor.userId }, (tx) =>
    tx
      .select({ displayName: userSignatures.displayName, displayTitle: userSignatures.displayTitle })
      .from(userSignatures)
      .where(and(eq(userSignatures.id, signatureId), eq(userSignatures.userId, actor.userId), eq(userSignatures.organizationId, actor.organizationId)))
      .limit(1),
  );
  if (signature && !statesTheRecord(await readSignerIdentity(actor), signature)) throw ApiError.conflict(SIGNATURE_OUTDATED);
}

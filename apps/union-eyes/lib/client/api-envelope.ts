/**
 * Reads what the application's own API answers, for browser code.
 *
 * withApi wraps whatever a handler returns as { success, data, timestamp }, so a handler that returns { data: row } (every crud-factory
 * item and list route) arrives as { success, data: { data: row } }. A failed call carries the standard error body { code, message, ... },
 * or { error: { message } } from a retired route. Nothing here substitutes a default: a body that is not the shape the caller expects is
 * an error for the caller to show, never an empty list or a blank record.
 */

export class ApiShapeError extends Error {
  constructor(what: string) {
    super(`Unexpected API response: ${what}`);
    this.name = 'ApiShapeError';
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a withApi route returned: the body's `data`. */
export function envelopeData(body: unknown): Record<string, unknown> {
  if (isRecord(body) && isRecord(body.data)) return body.data;
  throw new ApiShapeError('no data');
}

/** The record of an item route, which returns { data: record }. */
export function envelopeRow(body: unknown): Record<string, unknown> {
  const payload = envelopeData(body);
  if (isRecord(payload.data)) return payload.data;
  throw new ApiShapeError('no record');
}

/** The records of a list route, which returns { data: records }. */
export function envelopeRows(body: unknown): unknown[] {
  const payload = envelopeData(body);
  if (Array.isArray(payload.data)) return payload.data;
  throw new ApiShapeError('no list');
}

/** The page count of a list route, which returns { data, pagination: { totalPages } }; a list whose pages are unknown is not shown as one page. */
export function envelopePages(body: unknown): number {
  const { pagination } = envelopeData(body);
  if (isRecord(pagination) && typeof pagination.totalPages === 'number' && Number.isFinite(pagination.totalPages)) return pagination.totalPages;
  throw new ApiShapeError('no page count');
}

/**
 * The message a failed answer states, from the body that was already read: `message` (the framework's own `{ code, message }`), `error.message` or `error` (a route's own), or the AI feature
 * guard's `reason` with its `fallbackAdvice`.
 * A body that names none gives the fallback. A screen never reads `body.error` itself: depending on the route it is a string, an object, or not there at all.
 */
export function apiErrorMessage(body: unknown, fallback: string): string {
  const stated = statedMessage(body);
  return stated !== '' && !looksTechnical(stated) ? stated : fallback;
}

/**
 * Whether a message reads as an implementation diagnostic rather than a sentence for a person: a stack frame, a source path, SQL or a database
 * driver message, a connection string or a credential-shaped token, a thrown error class, a network error code, or text too long to be a sentence.
 * Such text is never shown, whatever the status.
 */
export function looksTechnical(message: string): boolean {
  return (
    message.length > 300 ||
    /[\r\n]/.test(message) ||
    /\bat\s+\S+\s*\(.*:\d+:\d+\)|\bat\s+(?:async\s+)?\S+:\d+:\d+/.test(message) ||
    /(?:^|[\s("'])(?:\/|[A-Za-z]:\\)(?:[\w.@-]+[\/\\])+[\w.@-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|sql|json)\b/.test(message) ||
    /node_modules|webpack-internal|\.next\/|\/usr\/|\/home\/|\/var\/|\/app\//.test(message) ||
    /\b(?:select\b[\s\S]*\bfrom|insert\s+into|update\s+\S+\s+set|delete\s+from|alter\s+table|create\s+table|drop\s+table)\b/i.test(message) ||
    /\b(?:relation|column|table|constraint|function|schema|role|database)\s+"[^"]+"|violates\s+\S+\s+constraint|syntax error at or near|duplicate key value|invalid input syntax|permission denied for|row-level security|\bpg_\w+|\bSQLSTATE\b/i.test(message) ||
    /\b(?:postgres(?:ql)?|mysql|mongodb|redis|amqp|https?):\/\/[^\s]*@|\bpassword authentication failed\b/i.test(message) ||
    /\beyJ[\w-]{8,}\.[\w-]{8,}\.|\b(?:sk|pk|rk)_(?:live|test)_\w+|\bBearer\s+[\w.-]{12,}|\bAKIA[0-9A-Z]{12,}/.test(message) ||
    /\b(?:[A-Z]\w*Error|PrismaClient\w*)\b\s*[:(]|\bE(?:CONNREFUSED|CONNRESET|TIMEDOUT|NOTFOUND|AI_AGAIN|PIPE)\b|\[object Object\]|\bundefined\b/.test(message) ||
    /\bstack trace\b/i.test(message)
  );
}

/** The message a response body states, unfiltered; '' when it states none. */
function statedMessage(body: unknown): string {
  if (isRecord(body)) {
    if (typeof body.message === 'string' && body.message) return body.message;
    if (isRecord(body.error) && typeof body.error.message === 'string' && body.error.message) return body.error.message;
    if (typeof body.error === 'string' && body.error) return body.error;
    // The AI feature guard refuses with { available: false, reason, fallbackAdvice }: the reason, and then what to do about it.
    if (typeof body.reason === 'string' && body.reason) {
      return typeof body.fallbackAdvice === 'string' && body.fallbackAdvice ? `${body.reason} ${body.fallbackAdvice}` : body.reason;
    }
  }
  return '';
}

/** A status line a screen composed for its own log ("Request failed with status 500", "HTTP 503", "(status 500)"): not a sentence for a person. */
const STATUS_LINE = /\bHTTP\s*\d{3}\b|\bstatus(?:\s+code)?\s*[:#]?\s*\d{3}\b|\bhttp error\b/i;
export const isStatusLine = (message: string): boolean => STATUS_LINE.test(message);

/** The screen's own sentence, or the status wording when what it offered is a status line. */
function plainFallback(status: number, fallback: string): string {
  if (fallback !== '' && !isStatusLine(fallback) && !looksTechnical(fallback)) return fallback;
  return STATUS_COPY.en[status] || (status >= 500 ? STATUS_COPY.en[500] : GENERIC_FAILURE.en);
}

/** The message a failed response states; the fallback when its body is not JSON or names none. */
export async function readApiError(response: Response, fallback: string): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return apiErrorMessageFor(response.status, body, fallback);
}

/** The message a failed answer states, from a body already read: nothing a server error or a diagnostic states is ever returned. */
export function apiErrorMessageFor(status: number, body: unknown, fallback: string): string {
  if (fallback === '') return status >= 500 ? '' : apiErrorMessage(body, '');
  if (status >= 500) return plainFallback(status, fallback);
  const stated = apiErrorMessage(body, '');
  return stated !== '' ? stated : plainFallback(status, fallback);
}

/**
 * What a failed request says to the person using the screen. A request the route answered with a refusal fails with an Error made from the message it stated (`apiErrorMessage`),
 * and that is shown. A request that never got an answer fails with a TypeError whose text is the browser's own ("Failed to fetch", "Load failed"): the screen's fallback is shown instead.
 */
export function failureText(error: unknown, fallback: string): string {
  if (error instanceof ApiFailure) return statedText(error, 'en') || fallback;
  return error instanceof Error && !looksTechnical(error.message) && !isStatusLine(error.message) && !(error instanceof TypeError) && error.message ? error.message : fallback;
}

export type FailureLanguage = 'en' | 'fr';

export const failureLanguage = (locale: string | null | undefined): FailureLanguage =>
  locale?.toLowerCase().startsWith('fr') ? 'fr' : 'en';

const STATUS_COPY: Readonly<Record<FailureLanguage, Readonly<Record<number, string>>>> = {
  en: {
    400: 'Some of the information could not be accepted. Check it and try again.',
    401: 'Your session has ended. Sign in again to continue.',
    403: 'You do not have permission to do this.',
    404: 'This item is no longer available.',
    409: 'This item changed while you were working. Refresh and try again.',
    422: 'Some of the information is not valid. Check it and try again.',
    413: 'The file or request is too large.',
    429: 'Too many requests. Wait a moment and try again.',
    500: 'The service is temporarily unavailable. Try again shortly.',
    501: 'This feature is not available yet.',
    502: 'The service is temporarily unavailable. Try again shortly.',
    503: 'The service is temporarily unavailable. Try again shortly.',
    504: 'The service took too long to answer. Try again shortly.',
  },
  fr: {
    400: 'Certaines informations n’ont pas pu être acceptées. Vérifiez-les, puis réessayez.',
    401: 'Votre session est terminée. Reconnectez-vous pour continuer.',
    403: 'Vous n’avez pas l’autorisation d’effectuer cette action.',
    404: 'Cet élément n’est plus disponible.',
    409: 'Cet élément a changé pendant votre travail. Actualisez, puis réessayez.',
    422: 'Certaines informations ne sont pas valides. Vérifiez-les, puis réessayez.',
    413: 'Le fichier ou la demande est trop volumineux.',
    429: 'Trop de demandes. Patientez un instant, puis réessayez.',
    500: 'Le service est momentanément indisponible. Réessayez sous peu.',
    501: 'Cette fonction n’est pas encore disponible.',
    502: 'Le service est momentanément indisponible. Réessayez sous peu.',
    503: 'Le service est momentanément indisponible. Réessayez sous peu.',
    504: 'Le service a mis trop de temps à répondre. Réessayez sous peu.',
  },
};

/** What a screen says when nothing more specific is known: never a status line, exception text or the browser's own wording. */
export const GENERIC_FAILURE: Readonly<Record<FailureLanguage, string>> = {
  en: 'Something went wrong. Try again.',
  fr: 'Une erreur s’est produite. Réessayez.',
};

/**
 * The server states its refusals in English. A French screen shows one of these only when it is a message we hold a French wording for;
 * every other refusal is worded from its status, or by the screen's own French fallback.
 */
const BARE_SERVER_MESSAGES: ReadonlySet<string> = new Set(['Unauthorized', 'Forbidden', 'Not found', 'Internal server error']);

const FRENCH_SERVER_MESSAGES: Readonly<Record<string, string>> = {
  // Legal holds
  'This record is under a legal hold and cannot be deleted': 'Une obligation légale de conservation s’applique à cet élément : il ne peut pas être supprimé.',
  // Files and pension claims
  'File content does not match its declared type': 'Le contenu du fichier ne correspond pas au type indiqué.',
  'Pension benefit claims cannot be filed here. File the claim with your pension plan administrator.':
    'Les demandes de prestations de retraite ne peuvent pas être déposées ici. Déposez la demande auprès de l’administrateur de votre régime de retraite.',
  'Pension administration authority is required': 'L’autorisation d’administrer les régimes de retraite est requise.',
  // Dictation, training results and votes
  'This recording was already sent': 'Cet enregistrement a déjà été envoyé.',
  'Insufficient voice transcription credits': 'Il ne reste plus assez de crédits de transcription vocale.',
  'A result can be recorded only for someone who attended': 'Un résultat ne peut être consigné que pour une personne présente.',
  'Open-roll voting is not available: ballots are secret.': 'Le vote par appel nominal n’est pas offert : les bulletins sont secrets.',
  // Signatures on letters
  'A signature carries your name as it is recorded on your membership, and a title you hold. Ask an administrator to correct your record.':
    'Une signature porte votre nom tel qu’il figure à votre fiche de membre, et un titre que vous détenez. Demandez à l’administration de corriger votre fiche.',
  'This signature states a name or a title that is no longer on your record. Create a new one.':
    'Cette signature porte un nom ou un titre qui ne figure plus à votre fiche. Créez-en une nouvelle.',
  // Documents
  'A privileged or highly sensitive document must be filed on the case it belongs to. Outside a case nobody could open it. To keep it to yourself, choose the representative confidential label.':
    'Un document privilégié ou très sensible doit être versé au dossier auquel il appartient. Hors d’un dossier, personne ne pourrait l’ouvrir. Pour le garder pour vous, choisissez l’étiquette « Confidentiel au représentant ».',
  // Pilot applications
  'Pilot applications can be read by the platform executive, or by platform staff whose mandate includes managing pilots, while they act from the platform organization.':
    'Les demandes de projet pilote peuvent être consultées par la direction de la plateforme, ou par le personnel de la plateforme dont le mandat comprend la gestion des projets pilotes et qui agit depuis l’organisation de la plateforme.',
  // Finishing the member profile
  'Your member profile requires administrator review.': 'Votre profil de membre doit être examiné par l’administration.',
  'Your account needs a valid contact email before membership setup can finish.':
    'Votre compte doit comporter une adresse courriel valide pour terminer l’inscription.',
  // A member’s access
  'Another administrator must change your own access': 'Une autre personne administratrice doit modifier votre propre accès.',
  'This person’s access was not fully ended. End it again now.': 'L’accès de cette personne n’a pas été entièrement retiré. Retirez-le de nouveau maintenant.',
  'This person’s access has not ended': 'L’accès de cette personne n’a pas pris fin.',
  'Restoring the access of someone who holds an office needs an independent approval': 'Rétablir l’accès d’une personne qui occupe une fonction exige une approbation indépendante.',
  'This person still holds mandates, delegations or case assignments from before. End each of them through governance, then restore access.': 'Cette personne détient encore des mandats, des délégations ou des dossiers d’avant. Mettez fin à chacun par la gouvernance, puis rétablissez l’accès.',
  'This person has no account here. Send them an invitation instead.': 'Cette personne n’a pas de compte ici. Envoyez-lui plutôt une invitation.',
  'This person’s access could not be restored. Nothing changed. Try again.': 'L’accès de cette personne n’a pas pu être rétabli. Rien n’a changé. Réessayez.',
  // Names and extracted records
  'Both names are required': 'Les deux noms sont obligatoires.',
  'The two names must be different': 'Les deux noms doivent être différents.',
  'The main name is itself recorded as another name: choose the name it points to': 'Le nom principal est lui-même inscrit comme autre nom : choisissez le nom auquel il renvoie.',
  'Someone else reviewed this record while you were reading it. Reload it before deciding.': 'Quelqu’un d’autre a révisé cette fiche pendant votre lecture. Rechargez-la avant de décider.',
  // Correspondence
  'Only a draft can be edited': 'Seul un brouillon peut être modifié.',
  'The correspondence is no longer a draft': 'Cette lettre n’est plus un brouillon.',
  'This letter is no longer at the step where that can be done': 'Cette lettre n’est plus à l’étape où cette action est possible.',
  'Choose who will sign this letter before submitting it for review': 'Choisissez la personne qui signera cette lettre avant de la soumettre à la révision.',
  'Only the assigned signer can sign this letter': 'Seule la personne désignée peut signer cette lettre.',
  'Choose one of your own signatures': 'Choisissez l’une de vos propres signatures.',
  'The drafter of a correspondence cannot approve it': 'La personne qui a rédigé une lettre ne peut pas l’approuver.',
  // Assignment
  'This representative is not available for new cases.': 'Cette personne n’est pas disponible pour de nouveaux dossiers.',
  'This representative has reached their limit of open cases.': 'Cette personne a atteint sa limite de dossiers ouverts.',
  // Representation protocol and triage designations
  'A protocol must be approved by someone other than its author.': 'Un protocole est approuvé par une autre personne que son auteur.',
  'This protocol version is no longer awaiting approval.': 'Cette version du protocole n’est plus en attente d’approbation.',
  'The current protocol is already approved.': 'Le protocole actuel est déjà approuvé.',
  'A designation cannot be granted to yourself.': 'Vous ne pouvez pas vous désigner vous-même.',
  'The designee is not an eligible staff member.': 'Cette personne ne traite ni dossiers ni conversations et ne peut pas être désignée.',
  'A live designation already exists.': 'Cette personne est déjà désignée pour cette file.',
  'expiresAt must be in the future and no more than 90 days away.': 'La date de fin doit être à venir et d’ici 90 jours.',
  // Incidents
  'This incident cannot be closed from its current state': 'Cet incident ne peut pas être fermé dans son état actuel.',
  'Current case transition authority is required': 'Fermer l’incident exige le pouvoir de faire avancer le dossier lié.',
  // Legal holds and knowledge sources
  'A hold is released by an administrator other than the one who placed it': 'Une mise en suspens est levée par un autre administrateur que celui qui l’a imposée.',
  'Legal hold not found': 'Cette mise en suspens est introuvable.',
  'Source not found or already revoked': 'Cette source est introuvable ou déjà révoquée.',
  'An import\'s items are decided by an administrator who did not run it': 'Les fiches d’une importation sont tranchées par un administrateur qui ne l’a pas lancée.',
  'An import is reversed by an administrator who did not run it': 'Une importation est annulée par un administrateur qui ne l’a pas lancée.',
  // Equity (app/api/equity)
  'Active purpose-bound equity consent is required': 'Votre accord est nécessaire avant tout enregistrement.',
  'The consent notice is not the current reviewed notice': 'L’avis de consentement a changé. Rechargez la page et lisez-le de nouveau.',
  'No active equity consent exists': 'Aucun accord en vigueur n’est consigné.',
  'Equity disclosure grants require a different grantor and grantee': 'Personne ne s’accorde à soi-même l’accès aux totaux sur l’équité.',
  'The grantee must be an active direct member of the organization': 'La personne autorisée doit être membre en règle de l’organisation.',
  'A live organization-scoped equity disclosure mandate is required': 'Un mandat en vigueur portant sur la communication de renseignements sur l’équité est requis.',
  'An active aggregate-only equity disclosure grant is required': 'Une autorisation en vigueur de consulter les totaux sur l’équité est requise.',
  // Votes (lib/voting, app/api/voting)
  'A strike or ratification vote takes the strike and ratification electorate, and no other vote does.': 'Un vote de grève ou de ratification prend l’électorat de grève et de ratification; aucun autre vote ne le prend.',
  'An attendance record cannot be later than the cut-off.': 'Un registre de présence ne peut pas être postérieur à la date de référence.',
  'An external result is recorded once, before the session is used.': 'Un résultat externe se consigne une seule fois, avant que la séance soit utilisée.',
  'Eligibility cannot change once the session has opened.': 'L’admissibilité ne peut plus changer une fois la séance ouverte.',
  'No rights policy was adopted at the cut-off; eligibility cannot be derived.': 'Aucune politique de droits n’était adoptée à la date de référence; l’admissibilité ne peut pas être établie.',
  'Nobody decides their own place on a voter list. Another administrator must.': 'Personne ne tranche sa propre inscription sur une liste électorale. Une autre personne administratrice doit le faire.',
  'Only a session conducted externally receives an external result.': 'Seule une séance tenue à l’externe reçoit un résultat externe.',
  'Only an administrator of this organization’s membership can read or decide the voter list.': 'Seule une personne qui administre les adhésions de cette organisation peut consulter ou trancher la liste électorale.',
  'The attendance record names someone who is not on this organization’s roster.': 'Le registre de présence nomme une personne qui ne figure pas au registre des membres de cette organisation.',
  'The attendance record holds a membership number that does not name exactly one member.': 'Le registre de présence contient un numéro de membre qui ne désigne pas exactement une personne.',
  'The certification cannot be in the future.': 'La certification ne peut pas être dans le futur.',
  'The certified result must name every option of the session exactly once.': 'Le résultat certifié doit nommer chaque choix de la séance exactement une fois.',
  'The cut-off must not be in the future.': 'La date de référence ne doit pas être dans le futur.',
  'The membership is too large for one snapshot; narrow it by bargaining unit.': 'L’effectif est trop grand pour une seule liste; limitez-la par unité de négociation.',
  'The voter list already says so.': 'La liste électorale l’indique déjà.',
  'The voter list cannot change once the session has opened.': 'La liste électorale ne peut plus changer une fois la séance ouverte.',
  'This session already has an eligibility list.': 'Cette séance a déjà une liste électorale.',
  'This session holds electronic ballots; methods are never mixed.': 'Cette séance contient des bulletins électroniques; les modes de scrutin ne se mélangent jamais.',
  'Two adopted policies confer this right on different terms. Settle which one applies before taking the snapshot.': 'Deux politiques adoptées accordent ce droit à des conditions différentes. Déterminez laquelle s’applique avant d’établir la liste.',
  'Internal server error': 'Le service est momentanément indisponible. Réessayez sous peu.',
  'Unauthorized': STATUS_COPY.fr[401],
  'Forbidden': STATUS_COPY.fr[403],
  'Not found': STATUS_COPY.fr[404],
};

/** A request the route answered with a refusal. `message` is what the server stated; it is shown only by `userFailureText`'s rules. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string | null;
  /** The reason the server stated, '' when it stated none; `message` carries the caller's own wording when it is a sentence, else the status wording; it is never a status line, so a screen that shows `message` stays safe. */
  readonly stated: string;
  constructor(status: number, stated: string, code: string | null = null, message: string = stated) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
    this.stated = stated;
  }
}

/**
 * A failure the screen words itself, in the reader's language: a check it made before sending, or an answer it could not use. Its text is shown as written, so only a
 * translated sentence belongs in one; what a server states is an `ApiFailure`.
 */
export class ScreenFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScreenFailure';
  }
}

/** The refusal a failed response states. A body that names no message leaves `message` empty, so the screen's fallback or the status wording is shown. */
export async function readApiFailure(response: Response, loggedMessage?: string): Promise<ApiFailure> {
  return apiFailureFrom(response.status, await response.json().catch(() => null), loggedMessage);
}

/** The same refusal, from a body that was already read. */
export function apiFailureFrom(status: number, body: unknown, loggedMessage?: string): ApiFailure {
  const code = isRecord(body) && typeof body.code === 'string' ? body.code : null;
  const stated = apiErrorMessageFor(status, body, '');
  return new ApiFailure(status, stated, code, stated || (loggedMessage ? plainFallback(status, loggedMessage) : ''));
}

/**
 * The words a person reads for a failure, in their language.
 *
 * An `ApiFailure` shows the server's stated reason in English only; in French it shows a held translation, else the wording of its status
 * (sign-in, permission, missing, changed, too large, busy, not available), else the screen's own fallback. A `ScreenFailure` is already in the
 * reader's language and is shown as written. Anything else (a TypeError from a request that got no answer, an ApiShapeError, a thrown string, an
 * `HTTP 500` line) shows the screen's fallback and never its own text.
 */
export function userFailureText(error: unknown, fallback: string | null, language: FailureLanguage): string {
  return statedText(error, language) || (fallback && !isStatusLine(fallback) ? fallback : '') || GENERIC_FAILURE[language];
}

/**
 * The refusal an error carries: an `ApiFailure`, or the error of a typed client (rules, membership, authority, agreements) that keeps the
 * status of the answer beside the message the server stated. A status line it composed for its own log is not a statement.
 */
function refusalOf(error: unknown): { status: number; stated: string } | null {
  if (error instanceof ApiFailure) return error;
  if (!(error instanceof Error) || !('status' in error) || typeof error.status !== 'number' || error.status < 400) return null;
  return { status: error.status, stated: isStatusLine(error.message) ? '' : error.message };
}

function statedText(problem: unknown, language: FailureLanguage): string {
  if (problem instanceof ScreenFailure) return problem.message;
  const error = refusalOf(problem);
  if (!error) return '';
  // Never expose server implementation details carried by 5xx responses, even when a backend includes a message.
  if (error.status >= 500) return STATUS_COPY[language][error.status] || STATUS_COPY[language][500];
  const stated = looksTechnical(error.stated) ? '' : error.stated;
  if (language === 'en') return (stated && !BARE_SERVER_MESSAGES.has(stated) ? stated : STATUS_COPY.en[error.status]) || stated || '';
  return FRENCH_SERVER_MESSAGES[stated] ?? STATUS_COPY.fr[error.status] ?? '';
}

/** The words for a response that was not ok, read once from its body. */
export async function readUserFailure(response: Response, fallback: string | null, language: FailureLanguage): Promise<string> {
  return userFailureText(await readApiFailure(response), fallback, language);
}

/**
 * The line a screen may add under its own message: what the server stated about a refusal, in the person's language, or null when the failure
 * says nothing a person can use (no answer, a body that is not the expected shape, a refusal with no statement and no status wording).
 */
export function failureDetail(error: unknown, language: FailureLanguage): string | null {
  return statedText(error, language) || null;
}
